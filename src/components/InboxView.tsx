"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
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
  reasons: { matched: string[]; missing: string[]; partial?: boolean } | null;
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
  last_run_at?: string | null;
  last_run?: { at: string; new: number; seen: number; checks: number; sources: { company: string; found: number; kept: number; error?: string }[] } | null;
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
};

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
  const { data, error } = await supabase().from("saved_searches").select("id, sources, last_run_at").order("created_at").limit(1).maybeSingle();
  if (error || !data || !(data.sources as unknown[])?.length) return;
  const last = data.last_run_at ? new Date(data.last_run_at as string).getTime() : 0;
  if (Date.now() - last < AUTO_EVERY_MS) return;
  const { data: busy } = await supabase().from("tasks").select("id").eq("kind", "search").in("status", ["queued", "running"]).limit(1);
  if (busy?.length) return;
  await enqueue([{ kind: "search", label: "Job search", detail: "daily", payload: {} }]).catch(() => {});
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
  useEffect(() => {
    callJson<{ adzuna: boolean }>("/api/search/status", {})
      .then((r) => setAdzunaReady(r.adzuna))
      .catch(() => setAdzunaReady(null));
  }, []);
  const tasks = useTasks();
  const searching = tasks.some((t) => t.kind === "search" && (t.status === "queued" || t.status === "running"));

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

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => onTaskDone((t) => (t.kind === "search" || t.kind === "check" ? load() : undefined)), [load]);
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

  async function checkFit(f: Found) {
    setBusyId(f.id);
    setError("");
    try {
      const { data, error } = await supabase().from("found_jobs").select("ad, reasons").eq("id", f.id).single();
      if (error) throw new Error(error.message);
      let text = (data?.ad as string | null) ?? "";
      // An excerpt (Adzuna): read the full ad from its page first, as Check a job does with a link.
      if ((data?.reasons as Found["reasons"])?.partial && f.url) {
        try {
          text = (await callJson<{ text: string }>("/api/fetch-ad", { url: f.url })).text;
        } catch {
          throw new Error("This ad's page couldn't be read. Open it, copy the ad's text and paste it in Check a job.");
        }
      }
      const ad = adForCheck({ title: f.title, company: f.company, location: f.location, ad: text });
      if (ad.length < 200) throw new Error("The board gave no text for this ad. Open it, copy the text and use Check a job.");
      const payload = { ad, url: f.url ?? undefined, foundId: f.id };
      if (queueAvailable()) await enqueue([{ kind: "check", label: "Fit check", detail: `${f.title}${f.company ? ` · ${f.company}` : ""}`, payload }]);
      else await callJson("/api/check", payload);
      await setStatus(f, "checking");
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
  return (
    <>
      <PageHeader
        title="Job inbox"
        sub={
          search ? (
            <>
              New ads for {search.keywords.length ? `the ${search.keywords.length} roles you look for` : "any role"}
              {search.sources.some((x) => x.kind === "adzuna") ? " across Switzerland" : ""}
              {search.sources.filter((x) => x.kind !== "adzuna").length ? `${search.sources.some((x) => x.kind === "adzuna") ? ", plus" : " from"} ${search.sources.filter((x) => x.kind !== "adzuna").length} employers you follow` : ""}, ranked against your CVs and
              Career Master. {search.last_run_at ? `Last searched ${ago(search.last_run_at)}.` : "Not searched yet."}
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
              <button className="btn primary" disabled={searching || !search.sources.length} onClick={runNow} title={!search.sources.length ? "Choose where to search in Search settings" : undefined}>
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

      {settings && (
        <SearchSettings
          initial={search ?? DEFAULT_SEARCH}
          isNew={!search}
          jobs={jobs}
          adzunaReady={adzunaReady}
          onSaved={async (runAfter) => {
            setSettings(false);
            await load();
            if (runAfter) await runNow();
          }}
        />
      )}

      {search?.sources.some((x) => x.kind === "adzuna") && adzunaReady === false && (
        <div className="panel-info small setup-card">
          <b>To search all companies, Belegfit needs a free Adzuna key.</b>
          <ol className="tight">
            <li>
              Register at{" "}
              <a href="https://developer.adzuna.com/signup" target="_blank" rel="noreferrer">
                developer.adzuna.com
              </a>{" "}
              (free, no payment details). You get an app ID and an app key.
            </li>
            <li>
              In Vercel: your project → Settings → Environment Variables, add <code>ADZUNA_APP_ID</code> and <code>ADZUNA_APP_KEY</code>. Mark the key
              Sensitive.
            </li>
            <li>Redeploy, then click Search now.</li>
          </ol>
          <span className="muted">Until then, only the employers you follow are searched. Keep the key out of chats and files.</span>
        </div>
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
                Last run: {last.sources.reduce((n, s) => n + s.found, 0)} ads read, {last.new} new, {last.checks} sent to a fit check
              </span>
            )}
          </div>

          {shown.length === 0 ? (
            <Empty>
              {tab === "new"
                ? search.sources.length
                  ? searching
                    ? "Searching the job boards…"
                    : "Nothing new. Search now, or add employers in Search settings."
                  : "Add the employers you want to follow in Search settings."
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
                        </span>
                        <span className="jr-why small clamp1" title={matched.join(", ")}>
                          {job && job.created_at < f.first_seen_at
                            ? `Already in your Jobs, saved ${fmtDate(job.created_at)}: not checked again`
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
  const [allCompanies, setAllCompanies] = useState(isNew || initial.sources.some((x) => x.kind === "adzuna"));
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
      setMsg("That link isn't a Greenhouse, Lever, Ashby or Workday job board. Open one of the employer's job ads and paste its link.");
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
      sources: [...(allCompanies ? [{ kind: "adzuna" as const, board: "ch", company: "All companies (Adzuna)" }] : []), ...sources],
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
    <Section title="Search settings" sub="Search by role, then see who's hiring. LinkedIn, jobs.ch and similar boards don't allow automatic reading, so they aren't used.">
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
        <input type="checkbox" checked={allCompanies} onChange={(e) => setAllCompanies(e.target.checked)} style={{ marginTop: 4 }} />
        <span>
          <b>All companies in Switzerland</b>, through Adzuna, which collects ads from many job sites.{" "}
          {adzunaReady === true ? (
            <span className="ok-text">Ready.</span>
          ) : adzunaReady === false ? (
            <span className="warn-text">Needs a free Adzuna key: the steps show in the inbox after you save.</span>
          ) : null}
          <span className="hint" style={{ display: "block" }}>
            Adzuna gives an excerpt of each ad: those ads are ranked on it, and read in full when you click Check fit.
          </span>
        </span>
      </label>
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
      <span className="hint">Works for employers on Greenhouse, Lever, Ashby or Workday: their ad links contain greenhouse.io, lever.co, ashbyhq.com or myworkdayjobs.com.</span>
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
