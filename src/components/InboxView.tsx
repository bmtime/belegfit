"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { DiscoveryState } from "@/lib/discovery";
import { adForCheck, suggestRoles } from "@/lib/job-search";
import { detectSource, type JobSource } from "@/lib/job-sources";
import { isMissingSchema } from "@/lib/runs";
import { supabase } from "@/lib/supabase-client";
import type { Job } from "@/lib/types";
import { callJson, fmtDate } from "./api";
import { enqueue, onTaskDone, queueAvailable, useTasks } from "./tasks";
import { Empty, JobLink, NextBadge, PageHeader, Section } from "./ui";

type Found = {
  id: string;
  source: string;
  company: string | null;
  title: string;
  location: string | null;
  url: string | null;
  posted_at: string | null;
  score: number | null;
  reasons: { matched: string[]; missing: string[]; partial?: boolean; via?: string } | null;
  status: "new" | "checking" | "saved" | "dismissed";
  job_id: string | null;
  first_seen_at: string;
  language: string | null;
};
type Search = {
  id?: string;
  name: string;
  keywords: string[];
  exclude: string[];
  places: string[];
  remote_ok: boolean;
  languages: string[];
  sources: JobSource[];
  daily_checks: number;
  use_directory?: boolean;
  discovery?: DiscoveryState | null;
  last_run_at?: string | null;
  last_run?: {
    at: string;
    new: number;
    seen: number;
    checks: number;
    completed?: number;
    next_offset?: number | null;
    sources: { company: string; found: number; kept: number; error?: string }[];
    directory?: { boards: number; read: number; found: number; kept: number; errors: number };
  } | null;
};
type Tab = "new" | "checking" | "saved" | "dismissed";
const TABS: [Tab, string][] = [
  ["new", "New"],
  ["checking", "Checking"],
  ["saved", "In Jobs"],
  ["dismissed", "Dismissed"],
];

/** A starting point; you change it in Search settings. */
const DEFAULT_SEARCH: Search = {
  name: "My search",
  keywords: ["product owner", "product manager", "product lead", "solution owner", "ai engineer"],
  exclude: ["intern", "internship", "praktikum", "werkstudent", "junior"],
  places: ["Zurich", "Switzerland", "Remote"],
  remote_ok: true,
  languages: ["en"],
  sources: [],
  daily_checks: 5,
  use_directory: true,
};

const ALERT_LABEL: Record<string, string> = { linkedin: "From your LinkedIn alert", indeed: "From your Indeed alert", jobsch: "From your jobs.ch alert", board: "From a job alert", other: "From a job alert" };
const ROUND_EVERY_MS = 30 * 24 * 3600_000;

const AUTO_EVERY_MS = 20 * 3600_000;
let autoTried = false;

/**
 * Once a day, when you open the app: run your saved search in the server queue.
 * (Vercel's free plan allows scheduled jobs only once a day and without your sign-in, so the
 * search runs as you, when you're here.)
 */
export async function maybeAutoSearch(): Promise<void> {
  if (autoTried || !queueAvailable()) return;
  autoTried = true;
  const { data, error } = await supabase().from("saved_searches").select("*").order("created_at").limit(1).maybeSingle();
  if (error || !data) return;
  const s = data as Search;
  await processInbound().catch(() => null);
  await maybeDiscover(s).catch(() => false);
  if (!s.sources?.length && s.use_directory === false) return;
  const last = s.last_run_at ? new Date(s.last_run_at).getTime() : 0;
  if (Date.now() - last < AUTO_EVERY_MS) return;
  const { data: busy } = await supabase().from("tasks").select("id").eq("kind", "search").in("status", ["queued", "running"]).limit(1);
  if (busy?.length) return;
  await enqueue([{ kind: "search", label: "Job search", detail: "daily", payload: {} }]).catch(() => {});
}

let inboundBusy: Promise<{ added: number; emails: number } | null> | null = null;
/** Alert emails the Gmail script sent in: their jobs go to the inbox (a few calls at most). */
export function processInbound(): Promise<{ added: number; emails: number } | null> {
  if (inboundBusy) return inboundBusy;
  inboundBusy = (async () => {
    const { count, error } = await supabase().from("inbound_emails").select("id", { count: "exact", head: true }).eq("status", "new");
    if (error || !count) return null;
    const total = { added: 0, emails: 0 };
    for (let i = 0; i < 4; i++) {
      const r = await callJson<{ added: number; emails: number; waiting: number }>("/api/inbound/process", {});
      total.added += r.added;
      total.emails += r.emails;
      if (!r.waiting || !r.emails) break;
    }
    return total;
  })().finally(() => {
    inboundBusy = null;
  });
  return inboundBusy;
}

/** Finding companies: started once, continued when a chain stopped, redone each month. */
async function maybeDiscover(s: Search, force = false): Promise<boolean> {
  if (s.use_directory === false) return false;
  const d = s.discovery;
  const due = !d || !d.done_at || Date.now() - new Date(d.done_at).getTime() > ROUND_EVERY_MS;
  if (!due && !force) return false;
  const { data: busy } = await supabase().from("tasks").select("id").eq("kind", "discover").in("status", ["queued", "running"]).limit(1);
  if (busy?.length) return false;
  await enqueue([{ kind: "discover", label: "Finding companies", detail: "with jobs in Switzerland", payload: {} }]);
  return true;
}

export function InboxView({ jobs, onOpen, startWithSettings }: { jobs: Job[]; onOpen: (id: string) => void; startWithSettings?: boolean }) {
  const [search, setSearch] = useState<Search | null | undefined>(undefined);
  const [found, setFound] = useState<Found[]>([]);
  const [missing, setMissing] = useState(false);
  const [tab, setTab] = useState<Tab>("new");
  const [settings, setSettings] = useState(!!startWithSettings);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [adzunaReady, setAdzunaReady] = useState<boolean | null>(null);
  const [alertOpen, setAlertOpen] = useState(false);
  const [pasteFor, setPasteFor] = useState("");
  useEffect(() => {
    callJson<{ adzuna: boolean }>("/api/search/status", {})
      .then((r) => setAdzunaReady(r.adzuna))
      .catch(() => setAdzunaReady(null));
  }, []);
  const tasks = useTasks();
  const searching = tasks.some((t) => t.kind === "search" && (t.status === "queued" || t.status === "running"));
  const discovering = tasks.some((t) => t.kind === "discover" && (t.status === "queued" || t.status === "running"));

  const load = useCallback(async () => {
    const sb = supabase();
    const s = await sb.from("saved_searches").select("*").order("created_at").limit(1).maybeSingle();
    if (s.error) {
      if (isMissingSchema(s.error.message)) setMissing(true);
      else setError(s.error.message);
      setSearch(null);
      return;
    }
    setSearch((s.data as Search | null) ?? null);
    const f = await sb
      .from("found_jobs")
      .select("id, source, company, title, location, url, posted_at, score, reasons, status, job_id, first_seen_at, language")
      .order("first_seen_at", { ascending: false })
      .limit(300);
    if (f.error) setError(f.error.message);
    else setFound((f.data ?? []) as Found[]);
  }, []);

  const [inboundNote, setInboundNote] = useState("");
  useEffect(() => {
    load();
    processInbound()
      .then((r) => {
        if (r?.emails) {
          setInboundNote(`Read ${r.emails} alert email${r.emails === 1 ? "" : "s"} from Gmail: ${r.added} new job${r.added === 1 ? "" : "s"}.`);
          load();
        }
      })
      .catch(() => {});
  }, [load]);
  useEffect(() => onTaskDone((t) => (t.kind === "search" || t.kind === "check" || t.kind === "discover" ? load() : undefined)), [load]);
  useEffect(() => {
    if (search === null && !missing) setSettings(true);
  }, [search, missing]);

  const jobById = useMemo(() => new Map(jobs.map((j) => [j.id, j])), [jobs]);
  const shown = found.filter((f) => f.status === tab).sort((a, b) => (tab === "new" ? (b.score ?? 0) - (a.score ?? 0) : 0));
  const count = (t: Tab) => found.filter((f) => f.status === t).length;

  async function runNow() {
    setError("");
    try {
      if (queueAvailable()) await enqueue([{ kind: "search", label: "Job search", detail: search?.name, payload: {} }]);
      else {
        await callJson("/api/search", {});
        await load();
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function setStatus(f: Found, status: Found["status"]) {
    setFound((xs) => xs.map((x) => (x.id === f.id ? { ...x, status } : x)));
    const { error } = await supabase().from("found_jobs").update({ status }).eq("id", f.id);
    if (error) setError(error.message);
  }

  async function checkFit(f: Found, pasted?: string) {
    setBusyId(f.id);
    setError("");
    try {
      const { data, error } = await supabase().from("found_jobs").select("ad, reasons, url").eq("id", f.id).single();
      if (error) throw new Error(error.message);
      let text = pasted ?? (data?.ad as string | null) ?? "";
      let url = (data?.url as string | null) ?? f.url;
      const partial = (data?.reasons as Found["reasons"])?.partial;
      if (!pasted && partial && f.reasons?.via === "alert") {
        // From an alert email: the full ad from the employer's own board (LinkedIn and Indeed aren't read).
        const r = await callJson<{ found: boolean; text?: string; url?: string }>("/api/search/full-ad", { foundId: f.id });
        if (!r.found) {
          setPasteFor(f.id);
          return;
        }
        text = r.text ?? "";
        url = r.url ?? url;
      } else if (!pasted && partial && f.url) {
        // An excerpt (Adzuna): read the full ad from its page first, as Check a job does with a link.
        try {
          text = (await callJson<{ text: string }>("/api/fetch-ad", { url: f.url })).text;
        } catch {
          throw new Error("This ad's page couldn't be read. Open it, copy the ad's text and paste it in Check a job.");
        }
      }
      if (pasted) await supabase().from("found_jobs").update({ ad: pasted.slice(0, 40_000), reasons: { ...(f.reasons ?? { matched: [], missing: [] }), partial: false } }).eq("id", f.id);
      const ad = adForCheck({ title: f.title, company: f.company, location: f.location, ad: text });
      if (ad.length < 200) throw new Error("The board gave no text for this ad. Open it, copy the text and use Check a job.");
      const payload = { ad, url: url ?? undefined, foundId: f.id };
      if (queueAvailable()) await enqueue([{ kind: "check", label: "Fit check", detail: `${f.title}${f.company ? ` · ${f.company}` : ""}`, payload }]);
      else await callJson("/api/check", payload);
      await setStatus(f, "checking");
      setPasteFor("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId("");
    }
  }

  if (missing)
    return (
      <>
        <PageHeader title="Job inbox" />
        <Empty>Job search needs database script 008 (supabase/migrations/008_job_search.sql).</Empty>
      </>
    );
  if (search === undefined) return <div className="muted">Loading…</div>;

  const last = search?.last_run;
  const followed = search?.sources.filter((x) => x.kind !== "adzuna").length ?? 0;
  const useDir = search ? search.use_directory !== false : false;
  const disc = search?.discovery;
  const canSearch = !!search && (followed > 0 || useDir);
  return (
    <>
      <PageHeader
        title="Job inbox"
        sub={
          search ? (
            <>
              New ads for {search.keywords.length ? `the ${search.keywords.length} roles you look for` : "any role"}
              {useDir ? " at companies in Switzerland" : ""}
              {followed ? `${useDir ? ", plus" : " from"} ${followed} employer${followed === 1 ? "" : "s"} you follow` : ""}, and from the job alerts you add, ranked against your CVs and Career
              Master. {search.last_run_at ? `Last searched ${ago(search.last_run_at)}.` : "Not searched yet."}
            </>
          ) : (
            "Search by role: new ads for the roles that fit your profile land here, ranked against your CVs and Career Master."
          )
        }
        actions={
          <>
            <button className="btn" aria-expanded={settings} onClick={() => setSettings((x) => !x)}>
              Search settings
            </button>
            {search && (
              <button className="btn" aria-expanded={alertOpen} onClick={() => setAlertOpen((x) => !x)}>
                Alert emails
              </button>
            )}
            {search && (
              <button className="btn primary" disabled={searching || !canSearch} onClick={runNow} title={!canSearch ? "Choose where to search in Search settings" : undefined}>
                {searching ? (
                  <>
                    <span className="spinner" /> Searching…
                  </>
                ) : (
                  "Search now"
                )}
              </button>
            )}
          </>
        }
      />
      {error && <div className="error">{error}</div>}
      {inboundNote && <div className="panel-info small">{inboundNote}</div>}

      {settings && (
        <SearchSettings
          initial={search ?? DEFAULT_SEARCH}
          isNew={!search}
          jobs={jobs}
          adzunaReady={adzunaReady}
          onSaved={async (runAfter) => {
            setSettings(false);
            await load();
            const { data } = await supabase().from("saved_searches").select("*").order("created_at").limit(1).maybeSingle();
            if (data) await maybeDiscover(data as Search).catch(() => {});
            if (runAfter) await runNow();
          }}
        />
      )}

      {alertOpen && search && (
        <AlertImport
          onDone={async () => {
            await load();
            setTab("new");
          }}
          onClose={() => setAlertOpen(false)}
        />
      )}

      {useDir && (!disc?.done_at || discovering) && (
        <DiscoveryCard
          state={disc ?? null}
          running={discovering}
          onStart={async () => {
            setError("");
            try {
              if (search) await maybeDiscover(search, true);
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      )}

      {last && last.sources.some((s) => s.error && !/adzuna key/i.test(s.error)) && (
        <div className="panel-warn small">
          <b>Some boards couldn&apos;t be read last time:</b>{" "}
          {last.sources
            .filter((s) => s.error && !/adzuna key/i.test(s.error))
            .map((s) => `${s.company}: ${s.error}`)
            .join("; ")}
          . Check them in Search settings.
        </div>
      )}

      {search && (
        <>
          <div className="toolbar">
            <div className="seg-tabs" role="group" aria-label="Show">
              {TABS.map(([id, label]) => (
                <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)}>
                  {label} <span className="seg-n">{count(id)}</span>
                </button>
              ))}
            </div>
            {last && (
              <span className="muted small">
                Last run: {last.sources.reduce((n, s) => n + s.found, 0) + (last.directory?.found ?? 0)} ads read
                {last.directory ? ` at ${last.directory.read} companies` : ""}, {last.new} new
                {last.completed ? `, ${last.completed} alert ads completed from the employer's board` : ""}, {last.checks} sent to a fit check
                {last.next_offset != null ? " (still reading)" : ""}
              </span>
            )}
          </div>

          {shown.length === 0 ? (
            <Empty>
              {tab === "new"
                ? canSearch
                  ? searching
                    ? "Searching the job boards…"
                    : "Nothing new. Search now, or add jobs from an alert email."
                  : "Choose where to search in Search settings, or add jobs from an alert email."
                : tab === "checking"
                  ? "No fit checks running."
                  : tab === "saved"
                    ? "Ads you checked or already had land in Jobs."
                    : "Nothing dismissed."}
            </Empty>
          ) : (
            <div className="jobrows">
              <div className="jobrow inbox-row jobrow-head" aria-hidden>
                <span>Role</span>
                <span>Why</span>
                <span>Quick match</span>
                <span>Next step</span>
                <span />
              </div>
              <ul>
                {shown.map((f) => {
                  const job = f.job_id ? jobById.get(f.job_id) : undefined;
                  const running = tasks.some((t) => t.kind === "check" && (t.status === "queued" || t.status === "running") && t.detail?.startsWith(f.title));
                  const matched = f.reasons?.matched ?? [];
                  return (
                    <li key={f.id}>
                      <div className="jobrow inbox-row">
                        <span className="jr-role">
                          {job ? (
                            <JobLink job={job} onOpen={onOpen} className="job-title clamp1">
                              {f.title}
                            </JobLink>
                          ) : f.url ? (
                            <a className="job-title clamp1" href={f.url} target="_blank" rel="noreferrer" title="Open the ad">
                              {f.title} ↗
                            </a>
                          ) : (
                            <span className="job-title clamp1">{f.title}</span>
                          )}
                          <span className="muted small clamp1">{[f.company, f.location, fmtDate(f.posted_at ?? f.first_seen_at)].filter(Boolean).join(" · ")}</span>
                          {f.source === "adzuna" && <span className="attr small">Jobs by Adzuna</span>}
                          {f.reasons?.via === "alert" && <span className="attr small">{ALERT_LABEL[f.source] ?? "From a job alert"}</span>}
                        </span>
                        <span className="jr-why small clamp1" title={matched.join(", ")}>
                          {job && job.created_at < f.first_seen_at
                            ? `Already in your Jobs, saved ${fmtDate(job.created_at)}: not checked again`
                            : f.reasons?.partial && f.reasons?.via === "alert"
                              ? "Matches your alert; Check fit looks for the full ad on the employer's board"
                              : matched.length ? `Your material mentions ${matched.slice(0, 4).join(", ")}` : f.language && f.language !== "en" ? `Ad in ${f.language}` : "No specific terms found"}
                        </span>
                        <span className="jr-fit">{f.score !== null && <span className="quick" title="Share of the ad's specific terms (tools, skills, names) that your CVs or Master mention. A rough ranking, not a fit check.">~{Math.round(f.score * 100)}%</span>}</span>
                        <span className="jr-next">
                          {job ? (
                            <NextBadge job={job} />
                          ) : f.status === "checking" || running ? (
                            <span className="small muted">
                              <span className="spinner" /> Checking…
                            </span>
                          ) : (
                            <button className="btn sm" disabled={busyId === f.id} onClick={() => checkFit(f)}>
                              Check fit
                            </button>
                          )}
                        </span>
                        <span className="jr-status">
                          {f.status === "dismissed" ? (
                            <button className="linkish small" onClick={() => setStatus(f, "new")}>
                              Restore
                            </button>
                          ) : f.status === "new" ? (
                            <button className="linkish small muted-link" onClick={() => setStatus(f, "dismissed")} aria-label={`Dismiss ${f.title}`}>
                              Dismiss
                            </button>
                          ) : null}
                        </span>
                      </div>
                      {pasteFor === f.id && (
                        <PasteAd
                          job={f}
                          busy={busyId === f.id}
                          onCheck={(text) => checkFit(f, text)}
                          onCancel={() => setPasteFor("")}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      )}
    </>
  );
}

function ago(iso: string): string {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

const list = (s: string) =>
  s
    .split(/[,\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

function SearchSettings({ initial, isNew, onSaved, jobs, adzunaReady }: { initial: Search; isNew: boolean; onSaved: (runAfter: boolean) => void; jobs: Job[]; adzunaReady: boolean | null }) {
  const [keywords, setKeywords] = useState(initial.keywords.join(", "));
  const [exclude, setExclude] = useState(initial.exclude.join(", "));
  const [places, setPlaces] = useState(initial.places.join(", "));
  const [remote, setRemote] = useState(initial.remote_ok);
  const [english, setEnglish] = useState(initial.languages.length === 1 && initial.languages[0] === "en");
  const [daily, setDaily] = useState(initial.daily_checks);
  const [sources, setSources] = useState<JobSource[]>(initial.sources.filter((x) => x.kind !== "adzuna"));
  const [allCompanies, setAllCompanies] = useState(initial.sources.some((x) => x.kind === "adzuna"));
  const [useDirectory, setUseDirectory] = useState(initial.use_directory !== false);
  const [showCompanies, setShowCompanies] = useState(false);
  const [profile, setProfile] = useState<{ cvs: string[]; bestFor: string[] } | null>(null);
  useEffect(() => {
    const sb = supabase();
    Promise.all([sb.from("cvs").select("name"), sb.from("career_master").select("data").maybeSingle()]).then(([c, m]) => {
      const items = ((m.data?.data as { master?: { items?: { bestFor?: string[] }[] } } | null)?.master?.items ?? []) as { bestFor?: string[] }[];
      setProfile({ cvs: ((c.data ?? []) as { name: string }[]).map((x) => x.name), bestFor: items.flatMap((i) => i.bestFor ?? []) });
    });
  }, []);
  const suggestions = profile
    ? suggestRoles(
        profile.cvs,
        profile.bestFor,
        jobs.filter((j) => ["send", "adjust"].includes(j.check_result?.coverage?.decision.kind ?? "")).map((j) => j.title ?? ""),
        list(keywords),
      )
    : [];
  const [link, setLink] = useState("");
  const [company, setCompany] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  function add() {
    const s = detectSource(link, company.trim());
    if (!s) {
      setMsg("That link isn't on a job board system Belegfit can read (Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Personio, Recruitee). Open one of the employer's job ads and paste its link.");
      return;
    }
    if (sources.some((x) => x.kind === s.kind && x.board.toLowerCase() === s.board.toLowerCase())) {
      setMsg(`${s.company} is already in your list.`);
      return;
    }
    setSources([...sources, s]);
    setLink("");
    setCompany("");
    setMsg(`Added ${s.company} (${s.kind}).`);
  }

  async function save(runAfter: boolean) {
    setBusy(true);
    setMsg("");
    const row = {
      name: initial.name || "My search",
      keywords: list(keywords),
      exclude: list(exclude),
      places: list(places),
      remote_ok: remote,
      languages: english ? ["en"] : [],
      sources: [...(allCompanies && adzunaReady ? [{ kind: "adzuna" as const, board: "ch", company: "All companies (Adzuna)" }] : []), ...sources],
      use_directory: useDirectory,
      daily_checks: Math.max(0, Math.min(20, Math.round(daily))),
      updated_at: new Date().toISOString(),
    };
    const sb = supabase();
    const { error } = isNew || !initial.id ? await sb.from("saved_searches").insert(row) : await sb.from("saved_searches").update(row).eq("id", initial.id);
    setBusy(false);
    if (error) return setMsg(error.message);
    onSaved(runAfter);
  }

  return (
    <Section title="Search settings" sub="Search by role, then see who's hiring. LinkedIn, Indeed and jobs.ch don't allow automatic reading: add their alert emails instead.">
      <div className="form-grid">
        <label className="span-2">
          Roles to look for
          <input type="text" value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="product owner, AI engineer" />
          <span className="hint">Comma-separated. A job&apos;s title must contain one of them, whatever the company.</span>
        </label>
        {suggestions.length > 0 && (
          <div className="span-2 suggest">
            <span className="hint">From your CVs, Career Master and the jobs worth sending:</span>
            {suggestions.map((t) => (
              <button key={t} type="button" className="pill" onClick={() => setKeywords((k) => [...list(k), t].join(", "))}>
                + {t}
              </button>
            ))}
          </div>
        )}
        <label>
          Leave out titles with
          <input type="text" value={exclude} onChange={(e) => setExclude(e.target.value)} placeholder="intern, junior" />
        </label>
        <label>
          Places
          <input type="text" value={places} onChange={(e) => setPlaces(e.target.value)} placeholder="Zurich, Switzerland" />
          <span className="hint">The location must mention one. Leave empty for anywhere.</span>
        </label>
        <label>
          Automatic fit checks a day
          <input type="number" min={0} max={20} value={daily} onChange={(e) => setDaily(Number(e.target.value))} />
          <span className="hint">The best-ranked new ads, about half a minute each. 0 turns it off.</span>
        </label>
      </div>
      <div className="row" style={{ gap: 20 }}>
        <label className="inline-field" style={{ fontWeight: 400 }}>
          <input type="checkbox" checked={remote} onChange={(e) => setRemote(e.target.checked)} /> Remote jobs count wherever they are
        </label>
        <label className="inline-field" style={{ fontWeight: 400 }}>
          <input type="checkbox" checked={english} onChange={(e) => setEnglish(e.target.checked)} /> English ads only
        </label>
      </div>

      <div className="label">Where to search</div>
      <label className="inline-field" style={{ fontWeight: 400, alignItems: "flex-start" }}>
        <input type="checkbox" checked={useDirectory} onChange={(e) => setUseDirectory(e.target.checked)} style={{ marginTop: 4 }} />
        <span>
          <b>Companies with jobs in Switzerland</b>, found by Belegfit on public job board systems (Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Personio,
          Recruitee). Free, with the full ad, so the best get a fit check by themselves.
          <span className="hint" style={{ display: "block" }}>
            {initial.discovery?.listed_at
              ? `${initial.discovery.swiss} companies with Swiss jobs so far, from ${initial.discovery.checked} boards checked.`
              : "The list is built the first time, in the background, and updated each month."}{" "}
            {!isNew && (
              <button type="button" className="linkish small" onClick={() => setShowCompanies((x) => !x)} aria-expanded={showCompanies}>
                {showCompanies ? "Hide the companies" : "See the companies"}
              </button>
            )}
          </span>
        </span>
      </label>
      {showCompanies && <CompaniesPanel />}
      {adzunaReady === true && (
        <label className="inline-field" style={{ fontWeight: 400, alignItems: "flex-start" }}>
          <input type="checkbox" checked={allCompanies} onChange={(e) => setAllCompanies(e.target.checked)} style={{ marginTop: 4 }} />
          <span>
            <b>Adzuna</b>, which collects ads from many job sites. <span className="ok-text">Key set up.</span>
            <span className="hint" style={{ display: "block" }}>
              Adzuna gives an excerpt of each ad: those ads are ranked on it, and read in full when you click Check fit.
            </span>
          </span>
        </label>
      )}
      <div className="label" style={{ marginTop: 4 }}>
        Employers you follow, optional ({sources.length})
      </div>
      <span className="hint">Their own job boards give the full ad, so the best of these get a fit check by themselves each day.</span>
      {sources.length > 0 && (
        <ul className="joblist">
          {sources.map((s, i) => (
            <li key={`${s.kind}:${s.board}`} className="joblist-item">
              <span className="joblist-main">
                <input
                  type="text"
                  aria-label="Company name"
                  value={s.company}
                  onChange={(e) => setSources(sources.map((x, j) => (j === i ? { ...x, company: e.target.value } : x)))}
                  style={{ maxWidth: 280, padding: "6px 10px", fontSize: 15 }}
                />
                <span className="muted small">
                  {s.kind} · {s.board}
                </span>
              </span>
              <button className="linkish small" onClick={() => setSources(sources.filter((_, j) => j !== i))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="add-source">
        <input type="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link to one of their job ads or their job board" aria-label="Job board link" />
        <input type="text" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Company name (optional)" aria-label="Company name" />
        <button className="btn" onClick={add} disabled={!link.trim()}>
          Add
        </button>
      </div>
      <span className="hint">For employers Belegfit doesn&apos;t find by itself, such as those on Workday (myworkdayjobs.com). Also works with Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Personio and Recruitee links.</span>
      {msg && <div className="small" style={{ color: "var(--accent-ink)" }}>{msg}</div>}
      <div className="btns">
        <button className="btn primary" disabled={busy} onClick={() => save(true)}>
          {busy ? "Saving…" : "Save and search now"}
        </button>
        <button className="btn" disabled={busy} onClick={() => save(false)}>
          Save
        </button>
      </div>
    </Section>
  );
}

function DiscoveryCard({ state, running, onStart }: { state: DiscoveryState | null; running: boolean; onStart: () => void }) {
  const steps = state?.steps ?? [];
  const listed = steps.filter((x) => x.pages !== null && x.next >= x.pages).length;
  const pages = steps.reduce((n, x) => n + (x.pages ?? 0), 0);
  const read = steps.reduce((n, x) => n + Math.min(x.next, x.pages ?? x.next), 0);
  const boards = steps.reduce((n, x) => n + x.found, 0);
  return (
    <div className="panel-info small setup-card">
      <b>{running ? "Finding companies with jobs in Switzerland…" : state ? "Finding companies paused." : "Belegfit hasn't looked for companies yet."}</b>{" "}
      {state ? (
        state.listed_at ? (
          <>
            {state.checked} job boards checked, {state.swiss} with jobs in Switzerland. The daily search already reads the ones found.
          </>
        ) : (
          <>
            Reading Common Crawl&apos;s public index of web pages: {listed} of {steps.length} board systems done
            {pages ? `, page ${read} of ${pages}` : ""}, {boards} board links so far. Then each board is checked once for Swiss jobs.
          </>
        )
      ) : (
        <>It reads a public index of web pages to find companies on job board systems, then checks each one once for Swiss jobs.</>
      )}
      {state?.last_error && !running && <span className="muted"> Last problem: {state.last_error}.</span>}{" "}
      {!running && (
        <button className="btn sm" onClick={onStart}>
          {state ? "Continue" : "Start"}
        </button>
      )}
      <span className="muted" style={{ display: "block" }}>
        It runs in the background in small steps and carries on when you open the app. The first round takes a while.
      </span>
    </div>
  );
}

function AlertImport({ onDone, onClose }: { onDone: () => void; onClose: () => void }) {
  const [mode, setMode] = useState<"gmail" | "paste">("gmail");
  const [text, setText] = useState("");
  const [html, setHtml] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const links = useMemo(() => (html.match(/<a\s/gi) ?? []).length, [html]);

  async function importIt() {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const r = await callJson<{ added: number; inJobs: number; already: number; excluded: number; read: number }>("/api/search/import", { html: html || undefined, text });
      const parts = [`${r.added} new in the inbox`];
      if (r.already) parts.push(`${r.already} already there`);
      if (r.inJobs) parts.push(`${r.inJobs} already in your Jobs`);
      if (r.excluded) parts.push(`${r.excluded} left out by your excluded words`);
      setMsg(`Read ${r.read} jobs: ${parts.join(", ")}.`);
      setText("");
      setHtml("");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Jobs from your alert emails" sub="LinkedIn, Indeed and jobs.ch alerts already match your search there. Their jobs come into the inbox from here.">
      <div className="seg-tabs" role="group" aria-label="How">
        <button aria-pressed={mode === "gmail"} onClick={() => setMode("gmail")}>
          From Gmail automatically
        </button>
        <button aria-pressed={mode === "paste"} onClick={() => setMode("paste")}>
          Paste an email
        </button>
      </div>
      {mode === "gmail" ? (
        <GmailSetup onClose={onClose} />
      ) : (
      <>
      <span className="hint">Open an alert email in your mail app, select all of it, copy, and paste it here. The links come along with the paste.</span>
      <textarea
        rows={7}
        value={text}
        placeholder="Paste the whole email here"
        aria-label="Alert email"
        onChange={(e) => {
          setText(e.target.value);
          if (!e.target.value) setHtml("");
        }}
        onPaste={(e) => {
          const h = e.clipboardData.getData("text/html");
          if (h) setHtml(h);
        }}
      />
      <span className="hint">
        {html ? `Pasted with ${links} links. ` : text ? "Pasted as plain text: links written out in the text are used. " : ""}
        The jobs go to the inbox. LinkedIn and Indeed pages aren&apos;t read: Check fit looks for the same ad on the employer&apos;s own job board, or asks you to paste
        it.
      </span>
      {err && <div className="error">{err}</div>}
      {msg && <div className="small ok-text">{msg}</div>}
      <div className="btns">
        <button className="btn primary" disabled={busy || !text.trim()} onClick={importIt}>
          {busy ? (
            <>
              <span className="spinner" /> Reading the email…
            </>
          ) : (
            "Add the jobs"
          )}
        </button>
        <button className="btn" onClick={onClose}>
          Close
        </button>
      </div>
      </>
      )}
    </Section>
  );
}

const GMAIL_QUERY = "{from:jobalerts-noreply@linkedin.com from:jobs-noreply@linkedin.com from:indeed.com from:jobs.ch} newer_than:14d -label:belegfit-sent";

export type Every = "hour" | "day" | "week";
export function gmailScript(url: string, key: string, every: Every = "day"): string {
  return `// Belegfit: sends your job alert emails to your Job inbox, on the schedule below, once you run setup().
// Keep this key private: anyone with it can add emails to your inbox.
const BELEGFIT_URL = "${url}/api/inbound";
const KEY = "${key}";
// How often: "hour", "day" (each morning, about 7:00) or "week" (Monday morning). To change it, edit this line, save, and run setup again.
const EVERY = "${every}";
const QUERY = '${GMAIL_QUERY}';

function sendAlerts() {
  const label = GmailApp.getUserLabelByName("belegfit-sent") || GmailApp.createLabel("belegfit-sent");
  for (const thread of GmailApp.search(QUERY, 0, 25)) {
    let ok = true;
    for (const m of thread.getMessages()) {
      const res = UrlFetchApp.fetch(BELEGFIT_URL, {
        method: "post",
        contentType: "application/json",
        muteHttpExceptions: true,
        payload: JSON.stringify({ key: KEY, id: m.getId(), from: m.getFrom(), subject: m.getSubject(), date: m.getDate().toISOString(), html: m.getBody(), text: m.getPlainBody() }),
      });
      if (res.getResponseCode() >= 300) {
        ok = false;
        console.log(m.getSubject() + ": " + res.getResponseCode() + " " + res.getContentText());
      }
    }
    if (ok) thread.addLabel(label);
  }
}

function setup() {
  for (const t of ScriptApp.getProjectTriggers()) ScriptApp.deleteTrigger(t);
  const t = ScriptApp.newTrigger("sendAlerts").timeBased();
  if (EVERY === "hour") t.everyHours(1).create();
  else if (EVERY === "week") t.onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).create();
  else t.everyDays(1).atHour(7).create();
  sendAlerts();
}
`;
}

function GmailSetup({ onClose }: { onClose: () => void }) {
  const [status, setStatus] = useState<{ has: boolean; last: string | null; waiting: number; done: number; failed: number } | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [every, setEvery] = useState<Every>("day");
  useEffect(() => {
    const sb = supabase();
    Promise.all([
      sb.from("inbound_keys").select("last_used_at").maybeSingle(),
      ...(["new", "done", "error"] as const).map((st) => sb.from("inbound_emails").select("id", { count: "exact", head: true }).eq("status", st)),
    ]).then(([k, n, d, e]) => {
      if (k.error) return setErr(isMissingSchema(k.error.message) ? "Needs database script 011 (supabase/migrations/011_inbound_alerts.sql)." : k.error.message);
      setStatus({ has: !!k.data, last: (k.data?.last_used_at as string | null) ?? null, waiting: n.count ?? 0, done: d.count ?? 0, failed: e.count ?? 0 });
    });
  }, []);
  async function makeKey() {
    if (status?.has && !confirm("A new key stops the old one. You'll need to paste the new script in Google Apps Script. Go on?")) return;
    setBusy(true);
    setErr("");
    try {
      setKey((await callJson<{ key: string }>("/api/inbound/key", {})).key);
      setStatus((s) => (s ? { ...s, has: true } : s));
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const script = key ? gmailScript(typeof window === "undefined" ? "" : window.location.origin, key, every) : "";
  return (
    <>
      <span className="hint">
        A small script in your own Google account (Google Apps Script, free) sends new alert emails to Belegfit on a schedule you choose and labels them <code>belegfit-sent</code>.
        Belegfit reads their jobs the next time you open it. Nothing else in your Gmail is read.
      </span>
      {err && <div className="error small">{err}</div>}
      {status && (
        <div className="small">
          {status.has ? (
            <>
              <b>Set up.</b> {status.last ? `Last email received ${ago(status.last)}.` : "No email received yet."} {status.done} read
              {status.waiting ? `, ${status.waiting} waiting` : ""}
              {status.failed ? `, ${status.failed} with no jobs found` : ""}.
            </>
          ) : (
            <b>Not set up yet.</b>
          )}
        </div>
      )}
      {!key ? (
        <div className="btns">
          <button className="btn primary" disabled={busy || !status} onClick={makeKey}>
            {status?.has ? "Make a new key and script" : "Set it up"}
          </button>
          <button className="btn" onClick={onClose}>
            Close
          </button>
        </div>
      ) : (
        <>
          <label className="inline-field" style={{ fontWeight: 400 }}>
            Send them
            <select value={every} onChange={(e) => { setEvery(e.target.value as Every); setCopied(false); }} style={{ width: "auto" }}>
              <option value="hour">every hour</option>
              <option value="day">daily, each morning</option>
              <option value="week">weekly, on Monday morning</option>
            </select>
          </label>
          <ol className="tight small">
            <li>
              Open{" "}
              <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">
                script.google.com → New project
              </a>{" "}
              (signed in with the Gmail account that gets your alerts).
            </li>
            <li>Replace the code there with the script below, and save.</li>
            <li>
              Choose <b>setup</b> in the function menu at the top, click <b>Run</b>, and allow access when Google asks (it shows &quot;Google hasn&apos;t verified this
              app&quot;: that&apos;s your own script; click Advanced → Go to the project).
            </li>
            <li>
              Done: it runs {every === "hour" ? "every hour" : every === "week" ? "each Monday morning" : "each morning"}. Your alerts of the last two weeks go in on the first
              run. To change how often later, edit the <code>EVERY</code> line in the script, save, and run <b>setup</b> again; the key stays the same.
            </li>
          </ol>
          <div className="row" style={{ gap: 8 }}>
            <button
              className="btn sm"
              onClick={() => {
                navigator.clipboard.writeText(script).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy the script"}
            </button>
            <span className="hint">The key is in the script and shown only now. Don&apos;t paste it into chats or files.</span>
          </div>
          <pre className="script-box">{script}</pre>
        </>
      )}
    </>
  );
}

function PasteAd({ job, busy, onCheck, onCancel }: { job: Found; busy: boolean; onCheck: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  return (
    <div className="panel-info small paste-ad">
      <b>The full ad wasn&apos;t found on {job.company || "the employer"}&apos;s own job board.</b>{" "}
      {job.url && (
        <>
          <a href={job.url} target="_blank" rel="noreferrer">
            Open the ad ↗
          </a>
          ,{" "}
        </>
      )}
      copy its text and paste it here.
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="The ad's text" aria-label={`Ad text for ${job.title}`} />
      <div className="btns">
        <button className="btn primary sm" disabled={busy || text.trim().length < 200} onClick={() => onCheck(text)}>
          Check fit
        </button>
        <button className="btn sm" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

type Board = { id: string; kind: string; board: string; company: string | null; status: string; swiss_jobs: number; total_jobs: number };
function CompaniesPanel() {
  const [rows, setRows] = useState<Board[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const sb = supabase();
    sb.from("company_boards")
      .select("id, kind, board, company, status, swiss_jobs, total_jobs")
      .in("status", ["swiss", "hidden"])
      .order("swiss_jobs", { ascending: false })
      .limit(1000)
      .then(({ data, error }) => (error ? setErr(isMissingSchema(error.message) ? "Needs database script 010 (supabase/migrations/010_company_boards.sql)." : error.message) : setRows((data ?? []) as Board[])));
    Promise.all(
      ["new", "swiss", "none", "gone", "error"].map(async (st) => [st, (await sb.from("company_boards").select("id", { count: "exact", head: true }).eq("status", st)).count ?? 0] as const),
    ).then((xs) => setCounts(Object.fromEntries(xs)));
  }, []);
  async function setHidden(b: Board, hidden: boolean) {
    const status = hidden ? "hidden" : "swiss";
    setRows((rs) => rs?.map((r) => (r.id === b.id ? { ...r, status } : r)) ?? null);
    const { error } = await supabase().from("company_boards").update({ status }).eq("id", b.id);
    if (error) setErr(error.message);
  }
  if (err) return <div className="error small">{err}</div>;
  if (!rows) return <div className="muted small">Loading…</div>;
  const name = (b: Board) => b.company || b.board.replace(/\.jobs\.personio\.(de|com)$/, "");
  const shown = rows.filter((b) => !q || `${name(b)} ${b.board}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="companies">
      <span className="hint">
        {counts.swiss ?? 0} with Swiss jobs · {counts.none ?? 0} without · {counts.new ?? 0} not checked yet · {(counts.gone ?? 0) + (counts.error ?? 0)} gone or unreadable. Hide a
        company to leave it out of the search.
      </span>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a company" aria-label="Find a company" />
      {shown.length === 0 ? (
        <Empty>{rows.length ? "No company matches." : "No companies with Swiss jobs found yet."}</Empty>
      ) : (
        <ul className="joblist companies-list">
          {shown.slice(0, 200).map((b) => (
            <li key={b.id} className="joblist-item">
              <span className="joblist-main">
                <span className={b.status === "hidden" ? "muted" : ""}>{name(b)}</span>
                <span className="muted small">
                  {b.kind} · {b.swiss_jobs} of {b.total_jobs} jobs in Switzerland
                </span>
              </span>
              <button className="linkish small" onClick={() => setHidden(b, b.status !== "hidden")}>
                {b.status === "hidden" ? "Show" : "Hide"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {shown.length > 200 && <span className="hint">Showing 200 of {shown.length}. Search to find the others.</span>}
    </div>
  );
}
