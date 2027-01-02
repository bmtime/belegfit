"use client";
import { useEffect, useMemo, useState } from "react";
import { planRechecks, type CvLite, type RecheckPlan } from "@/lib/cv-fit";
import type { DecisionKind } from "@/lib/coverage";
import { dueLabel } from "@/lib/followups";
import { reqKey } from "@/lib/grounding";
import { PROMPT_VERSION } from "@/lib/prompts";
import { supabase } from "@/lib/supabase-client";
import type { Job, JobStatus } from "@/lib/types";
import { callApi, fmtDate, today } from "./api";
import { cancelTasks, enqueue, queueAvailable, track, useTasks } from "./tasks";
import { DuplicatesPanel } from "./Duplicates";
import { Empty, FitBar, JobLink, NEXT_LABEL, NextBadge, PageHeader, StatusBadge } from "./ui";

type Verdict = "apply" | "stretch" | "skip";
type Sort = "newest" | "fit" | "follow";
const RANK: Record<Verdict, number> = { apply: 0, stretch: 1, skip: 2 };
const NEXT_RANK: Record<DecisionKind, number> = { send: 0, adjust: 1, tailor: 2, no_tailor: 3 };
/** Status groups for the filter: open work first, finished ones together. */
type Group = "all" | "open" | "applied" | "closed" | "follow";
const OPEN: JobStatus[] = ["saved"];
const APPLIED: JobStatus[] = ["applied", "interview", "offer"];
const CLOSED: JobStatus[] = ["rejected", "skipped"];

/** The verdict that counts: yours if you gave one, else the re-check with your notes, else the agent's. */
function bestVerdict(j: Job): Verdict | null {
  return (j.my_verdict ?? j.feedback?.reassessed?.verdict.verdict ?? j.agent_verdict ?? null) as Verdict | null;
}

function mustMissing(j: Job): string[] {
  const r = j.check_result;
  if (!r) return [];
  const st = new Map(r.matches.map((m) => [m.req_id, m.status]));
  const notes = j.feedback?.rows ?? {};
  return r.extract.requirements
    .filter((q) => q.type === "must")
    .filter((q) => {
      // A row you (or the re-check) marked as covered no longer counts as missing.
      const mine = notes[reqKey(q.text)]?.status;
      const re = j.feedback?.reassessed?.rows.find((x) => x.req_id === q.id)?.status;
      return (mine ?? re ?? st.get(q.id)) === "missing";
    })
    .map((q) => q.text);
}

/** One short line on why: the first missing must-have, else the CV to use, else the summary. */
function reason(j: Job): { text: string; warn?: boolean } {
  const miss = mustMissing(j);
  if (miss.length) return { text: `Missing: ${miss[0]}${miss.length > 1 ? ` (+${miss.length - 1} more)` : ""}`, warn: true };
  const d = j.check_result?.coverage?.decision;
  if (d?.kind === "adjust" && d.cv_name) return { text: `Add ${d.add.length} line${d.add.length === 1 ? "" : "s"} to ${d.cv_name}` };
  if (d?.kind === "send" && d.cv_name) return { text: `Use ${d.cv_name}` };
  return { text: j.feedback?.reassessed?.verdict.summary ?? j.check_result?.verdict.summary ?? "" };
}

const nextOf = (j: Job) => j.check_result?.coverage?.decision.kind;

export function JobsView({ jobs, onOpen, onRefresh, onNew }: { jobs: Job[]; onOpen: (id: string) => void; onRefresh?: () => void; onNew?: () => void }) {
  const [group, setGroup] = useState<Group>("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [next, setNext] = useState<DecisionKind | "all">("all");
  const [recheck, setRecheck] = useState(false);
  const [cvs, setCvs] = useState<CvLite[]>([]);
  const [hasMaster, setHasMaster] = useState(false);
  const tasks = useTasks();
  useEffect(() => {
    supabase()
      .from("cvs")
      .select("id, name, text")
      .then(({ data }) => setCvs(((data ?? []) as CvLite[]).filter((c) => c.text.trim())));
    supabase()
      .from("career_master")
      .select("user_id")
      .maybeSingle()
      .then(({ data }) => setHasMaster(!!data));
  }, []);

  const t = today();
  const isDue = (j: Job) => !!j.follow_up_at && j.follow_up_at <= t && (j.status === "applied" || j.status === "interview");
  const inGroup = (j: Job, g: Group) =>
    g === "all" || (g === "open" && OPEN.includes(j.status)) || (g === "applied" && APPLIED.includes(j.status)) || (g === "closed" && CLOSED.includes(j.status)) || (g === "follow" && isDue(j));
  const gCount = (g: Group) => jobs.filter((j) => inGroup(j, g)).length;
  const nCount = (k: DecisionKind) => jobs.filter((j) => inGroup(j, group) && nextOf(j) === k).length;
  const plan = useMemo(() => (cvs.length ? planRechecks(jobs, cvs, hasMaster, PROMPT_VERSION) : []), [jobs, cvs, hasMaster]);
  const stale = plan.filter((p) => p.pick).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = jobs.filter(
      (j) =>
        inGroup(j, group) &&
        (next === "all" || nextOf(j) === next) &&
        (!needle || [j.title, j.company, j.location].some((x) => x?.toLowerCase().includes(needle))),
    );
    const bySort = {
      newest: (a: Job, b: Job) => b.created_at.localeCompare(a.created_at),
      fit: (a: Job, b: Job) => {
        const na = nextOf(a);
        const nb = nextOf(b);
        const va = bestVerdict(a);
        const vb = bestVerdict(b);
        return (na ? NEXT_RANK[na] : 4) - (nb ? NEXT_RANK[nb] : 4) || (va ? RANK[va] : 3) - (vb ? RANK[vb] : 3);
      },
      follow: (a: Job, b: Job) => (a.follow_up_at ?? "9999").localeCompare(b.follow_up_at ?? "9999"),
    }[sort];
    return [...list].sort(bySort);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobs, group, next, q, sort, t]);

  const groups: { id: Group; label: string }[] = [
    { id: "all", label: "All" },
    { id: "open", label: "To decide" },
    { id: "applied", label: "Applied" },
    { id: "closed", label: "Closed" },
  ];
  const due = gCount("follow");
  const filtered = group !== "all" || next !== "all" || !!q.trim();

  return (
    <>
      <PageHeader
        title="Jobs"
        sub={
          jobs.length
            ? `${jobs.length} checked · ${jobs.filter((j) => nextOf(j) === "send").length} ready to send · ${jobs.filter((j) => nextOf(j) === "adjust").length} to adjust`
            : "Every job you check lands here."
        }
        actions={
          <>
            {plan.length > 0 && (
              <button className="btn" aria-expanded={recheck} onClick={() => setRecheck((x) => !x)}>
                Re-check{stale > 0 && <span className="count">{stale}</span>}
              </button>
            )}
            {onNew && (
              <button className="btn primary" onClick={onNew}>
                + Check a job
              </button>
            )}
          </>
        }
      />

      <DuplicatesPanel jobs={jobs} onOpen={onOpen} onChanged={onRefresh} />

      {recheck && plan.length > 0 && <Recheck jobs={jobs} cvs={cvs} plan={plan} onOpen={onOpen} onRefresh={onRefresh} onClose={() => setRecheck(false)} />}

      {jobs.length > 0 && (
        <div className="toolbar">
          <div className="seg-tabs" role="group" aria-label="Show jobs">
            {groups.map((g) => (
              <button key={g.id} aria-pressed={group === g.id} onClick={() => setGroup(g.id)}>
                {g.label} <span className="seg-n">{gCount(g.id)}</span>
              </button>
            ))}
            {due > 0 && (
              <button className="seg-warn" aria-pressed={group === "follow"} onClick={() => setGroup("follow")}>
                Follow up <span className="seg-n">{due}</span>
              </button>
            )}
          </div>
          <div className="toolbar-right">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search role, company or place" />
            {jobs.some((j) => j.check_result?.coverage) && (
              <select value={next} onChange={(e) => setNext(e.target.value as DecisionKind | "all")} aria-label="Filter by next step">
                <option value="all">Any next step</option>
                {(Object.keys(NEXT_LABEL) as DecisionKind[]).map((k) => (
                  <option key={k} value={k}>
                    {NEXT_LABEL[k]} ({nCount(k)})
                  </option>
                ))}
              </select>
            )}
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
              <option value="newest">Newest</option>
              <option value="fit">Best fit</option>
              <option value="follow">Follow-up date</option>
            </select>
          </div>
        </div>
      )}

      {jobs.length === 0 ? (
        <Empty
          action={
            onNew && (
              <button className="btn primary" onClick={onNew}>
                Check your first job
              </button>
            )
          }
        >
          No jobs yet.
        </Empty>
      ) : shown.length === 0 ? (
        <Empty
          action={
            filtered && (
              <button
                className="btn"
                onClick={() => {
                  setGroup("all");
                  setNext("all");
                  setQ("");
                }}
              >
                Clear filters
              </button>
            )
          }
        >
          No jobs match.
        </Empty>
      ) : (
        <div className="jobrows">
          <div className="jobrow jobrow-head" aria-hidden>
            <span>Role</span>
            <span>Why</span>
            <span>Fit</span>
            <span>Next step</span>
            <span>Status</span>
          </div>
          <ul>
          {shown.map((j) => {
            const running = tasks.find((x) => x.status === "running" && x.jobId === j.id);
            const why = reason(j);
            const r = j.check_result;
            return (
              <li key={j.id}>
              <JobLink job={j} onOpen={onOpen} className="jobrow">
                <span className="jr-role">
                  <span className="job-title clamp1" title={j.title ?? undefined}>{j.title || "Untitled role"}</span>
                  <span className="muted small clamp1">{[j.company, fmtDate(j.created_at)].filter(Boolean).join(" · ")}</span>
                </span>
                <span className={`jr-why small clamp1${why.warn ? " warn-text" : ""}`} title={why.text}>
                  {why.text}
                </span>
                <span className="jr-fit">{r && <FitBar counts={r.counts} />}</span>
                <span className="jr-next">
                  {running ? (
                    <span className="small muted">
                      <span className="spinner" /> Checking…
                    </span>
                  ) : (
                    <NextBadge job={j} />
                  )}
                </span>
                <span className="jr-status small">
                  <StatusBadge status={j.status} />
                  {j.follow_up_at && (j.status === "applied" || j.status === "interview") && (
                    <span className={isDue(j) ? "warn-text" : "muted"}>{dueLabel(j.follow_up_at, t)}</span>
                  )}
                </span>
              </JobLink>
              </li>
            );
          })}
          </ul>
        </div>
      )}
    </>
  );
}

/** Re-check several jobs, each with the CV that fits it best, one after another. */
export function Recheck({ jobs, cvs, plan, onOpen, onRefresh, onClose }: { jobs: Job[]; cvs: CvLite[]; plan: RecheckPlan[]; onOpen: (id: string) => void; onRefresh?: () => void; onClose: () => void }) {
  const [picked, setPicked] = useState<Record<string, boolean> | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  type RunState = { ids: string[]; done: string[]; failed: Record<string, string>; before: Record<string, Verdict | null>; cv: Record<string, string | null>; stopped: boolean; taskOf?: Record<string, string> };
  const [started, setRun] = useState<RunState | null>(null);
  const all = useTasks();
  // With the server queue, progress comes from the tasks themselves (it survives changing page).
  const run: RunState | null = useMemo(() => {
    if (!started?.taskOf) return started;
    const st = (id: string) => all.find((t) => t.id === started.taskOf![id]);
    return {
      ...started,
      done: started.ids.filter((id) => st(id)?.status === "done"),
      failed: Object.fromEntries(started.ids.filter((id) => st(id)?.status === "error").map((id) => [id, st(id)!.error ?? "Failed"])),
      stopped: started.ids.some((id) => st(id)?.status === "cancelled"),
    };
  }, [started, all]);
  const [stop, setStop] = useState(false);
  const stopRef = useMemo(() => ({ v: false }), []);
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const sel = (p: RecheckPlan) => (picked ? !!picked[p.jobId] : p.pick);
  // By default the check itself picks the CV (it looks at all of them); you can still force one.
  const cvOf = (p: RecheckPlan) => cvs.find((c) => c.id === choice[p.jobId]) ?? null;
  const running = !!run && (run.taskOf
    ? run.ids.some((id) => ["queued", "running"].includes(all.find((t) => t.id === run.taskOf![id])?.status ?? ""))
    : run.done.length + Object.keys(run.failed).length < run.ids.length && !run.stopped);

  async function start() {
    const rows = plan.filter(sel);
    if (!rows.length) return;
    stopRef.v = false;
    setStop(false);
    const state = {
      ids: rows.map((r) => r.jobId),
      done: [] as string[],
      failed: {} as Record<string, string>,
      before: Object.fromEntries(rows.map((r) => [r.jobId, bestVerdict(byId.get(r.jobId)!)])),
      cv: Object.fromEntries(rows.map((r) => [r.jobId, cvOf(r)?.name ?? null])),
      stopped: false,
    };
    if (queueAvailable()) {
      // All go into the server queue at once; it runs them one at a time. You can leave the page.
      const added = await enqueue(
        rows.map((r) => {
          const j = byId.get(r.jobId)!;
          const cv = cvOf(r);
          return { kind: "check" as const, label: "Fit check", detail: `${j.title || "Untitled role"} · ${cv?.name ?? "all your CVs"}`, payload: { ad: j.ad, url: j.url ?? undefined, jobId: j.id, cvId: cv?.id }, jobId: j.id };
        }),
      );
      setRun({ ...state, taskOf: Object.fromEntries(rows.map((r, i) => [r.jobId, added[i].id])) });
      return;
    }
    setRun({ ...state });
    // One at a time, so the model's rate limit isn't hit and each result shows up as it lands.
    for (const r of rows) {
      if (stopRef.v) {
        state.stopped = true;
        setRun({ ...state });
        break;
      }
      const j = byId.get(r.jobId)!;
      const cv = cvOf(r);
      try {
        await track("Fit check", callApi("/api/check", { ad: j.ad, url: j.url ?? undefined, jobId: j.id, cvId: cv?.id }), {
          detail: `${j.title || "Untitled role"} · ${cv?.name ?? "all your CVs"}`,
          jobId: j.id,
          kind: "rerun",
        });
        state.done.push(j.id);
      } catch (e) {
        state.failed[j.id] = (e as Error)?.message ?? "Failed";
      }
      setRun({ ...state, done: [...state.done], failed: { ...state.failed } });
      onRefresh?.();
    }
  }

  if (!plan.length) return null;
  return (
    <div className="card recheck">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ margin: 0 }}>Re-check with best CVs</h2>
        {!running && (
          <button className="linkish small" onClick={() => { setRun(null); onClose(); }}>
            Close
          </button>
        )}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Ticked jobs get a new fit check against all your CVs and your Career Master; the check picks the best CV unless you choose one. Notes stay, drafts
        are cleared. About half a minute each, on the server: you can leave this page.
      </p>
      <div className="scroll">
        <table className="t">
          <thead>
            <tr>
              <th style={{ width: 30 }} />
              <th>Job</th>
              <th>Now</th>
              <th>CV</th>
              <th>Why</th>
            </tr>
          </thead>
          <tbody>
            {plan.map((p) => {
              const j = byId.get(p.jobId)!;
              const used = cvs.find((c) => c.id === j.cv_id);
              const v = bestVerdict(j);
              const st = run?.ids.includes(p.jobId) ? (run.failed[p.jobId] ? "failed" : run.done.includes(p.jobId) ? "done" : run.stopped ? "stopped" : "waiting") : null;
              const was = run?.before[p.jobId];
              return (
                <tr key={p.jobId}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Re-check ${j.title}`}
                      checked={sel(p)}
                      disabled={!!run}
                      onChange={(e) => setPicked({ ...Object.fromEntries(plan.map((x) => [x.jobId, sel(x)])), [p.jobId]: e.target.checked })}
                    />
                  </td>
                  <td>
                    <button className="linkish" onClick={() => onOpen(j.id)} style={{ textAlign: "left" }}>
                      {j.title || "Untitled role"}
                    </button>
                    <div className="muted small">{[j.company, j.status].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="small">
                    {st === "done" && was !== undefined ? (
                      <>
                        <span className="muted">{was ?? "–"}</span> → <b className={v ? `v-${v}` : ""}>{v ?? "–"}</b>
                      </>
                    ) : (
                      <b className={v ? `v-${v}` : ""}>{v ?? "–"}</b>
                    )}
                    <div className="muted">{used ? used.name : j.cv_name ? `${j.cv_name} (deleted)` : "no CV"}</div>
                  </td>
                  <td className="small">
                    {run ? (
                      <>
                        {run.cv[p.jobId] ?? "Best fit, decided by the check"}
                        {st === "done" && j.check_result?.coverage && (
                          <div>
                            <span className={`next n-${j.check_result.coverage.decision.kind}`}>{NEXT_LABEL[j.check_result.coverage.decision.kind]}</span>{" "}
                            <span className="muted">{j.cv_name}</span>
                          </div>
                        )}
                        {st && <div className={st === "failed" ? "err-text" : "muted"}>{st === "failed" ? run.failed[p.jobId] : st === "waiting" ? (run.taskOf ? (all.find((t) => t.id === run.taskOf![p.jobId])?.status === "running" ? "checking…" : "waiting") : run.done.length + Object.keys(run.failed).length === run.ids.indexOf(p.jobId) ? "checking…" : "waiting") : st}</div>}
                      </>
                    ) : (
                      <select value={choice[p.jobId] ?? ""} onChange={(e) => setChoice({ ...choice, [p.jobId]: e.target.value })} aria-label="CV to use" style={{ width: "auto", maxWidth: 220 }}>
                        <option value="">Best fit (the check decides)</option>
                        {cvs.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td className="small muted">{p.reasons.length ? p.reasons.join("; ") : "up to date"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        {!run && (
          <button className="btn primary" disabled={!plan.some(sel)} onClick={start}>
            Re-check {plan.filter(sel).length} job{plan.filter(sel).length === 1 ? "" : "s"}
          </button>
        )}
        {running && (
          <>
            <span className="muted small">
              {run!.done.length + Object.keys(run!.failed).length} of {run!.ids.length} done
            </span>
            <button className="btn" disabled={stop} onClick={() => {
              stopRef.v = true;
              setStop(true);
              // Queued ones are taken out; the one running finishes.
              if (run?.taskOf) cancelTasks(run.ids.map((id) => run.taskOf![id]).filter((tid) => all.find((t) => t.id === tid)?.status === "queued"));
            }}>
              {stop ? "Stopping after this one…" : "Stop after this one"}
            </button>
          </>
        )}
        {run && !running && (
          <span className="small">
            {run.done.length} re-checked{Object.keys(run.failed).length ? `, ${Object.keys(run.failed).length} failed` : ""}
            {run.stopped ? ", stopped early" : ""}. Verdicts show before → after.
          </span>
        )}
      </div>
    </div>
  );
}
