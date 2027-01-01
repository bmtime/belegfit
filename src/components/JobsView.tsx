"use client";
import { useEffect, useMemo, useState } from "react";
import { planRechecks, suggestCv, type CvLite, type RecheckPlan } from "@/lib/cv-fit";
import type { DecisionKind } from "@/lib/coverage";
import { reqKey } from "@/lib/grounding";
import { PROMPT_VERSION } from "@/lib/prompts";
import { supabase } from "@/lib/supabase-client";
import { STATUSES, type Job, type JobStatus } from "@/lib/types";
import { callApi, fmtDate, fmtDay, today } from "./api";
import { cancelTasks, enqueue, queueAvailable, track, useTasks } from "./tasks";

const ORDER: JobStatus[] = ["saved", "applied", "interview", "offer", "rejected", "skipped"];
type Verdict = "apply" | "stretch" | "skip";
type Sort = "newest" | "fit" | "follow";
const RANK: Record<Verdict, number> = { apply: 0, stretch: 1, skip: 2 };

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

const NEXT: Record<DecisionKind, string> = { send: "Send", adjust: "Adjust", tailor: "Tailor", no_tailor: "Don't tailor" };

const modelName = (m: string | null) => (m ? m.replace(/^(azure|gemini|ollama):/, "") : "");

export function JobsView({ jobs, onOpen, onRefresh }: { jobs: Job[]; onOpen: (id: string) => void; onRefresh?: () => void }) {
  const [filter, setFilter] = useState<JobStatus | "all">("all");
  const [verdict, setVerdict] = useState<Verdict | "all">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [next, setNext] = useState<DecisionKind | "all">("all");
  const [cvs, setCvs] = useState<CvLite[]>([]);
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
  const [hasMaster, setHasMaster] = useState(false);

  const t = today();
  const due = jobs
    .filter((j) => j.follow_up_at && j.follow_up_at <= t && (j.status === "applied" || j.status === "interview"))
    .sort((a, b) => (a.follow_up_at ?? "").localeCompare(b.follow_up_at ?? ""));
  const count = (s: JobStatus) => jobs.filter((j) => j.status === s).length;
  const vCount = (v: Verdict) => jobs.filter((j) => bestVerdict(j) === v).length;
  const staleCv = cvs.length ? jobs.filter((j) => !cvs.some((c) => c.id === j.cv_id)).length : 0;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = jobs.filter(
      (j) =>
        (filter === "all" || j.status === filter) &&
        (verdict === "all" || bestVerdict(j) === verdict) &&
        (next === "all" || j.check_result?.coverage?.decision.kind === next) &&
        (!needle || [j.title, j.company, j.location].some((x) => x?.toLowerCase().includes(needle))),
    );
    const bySort = {
      newest: (a: Job, b: Job) => b.created_at.localeCompare(a.created_at),
      fit: (a: Job, b: Job) => {
        const va = bestVerdict(a);
        const vb = bestVerdict(b);
        return (va ? RANK[va] : 3) - (vb ? RANK[vb] : 3) || (b.check_result?.verdict.confidence ?? 0) - (a.check_result?.verdict.confidence ?? 0);
      },
      follow: (a: Job, b: Job) => (a.follow_up_at ?? "9999").localeCompare(b.follow_up_at ?? "9999"),
    }[sort];
    return [...list].sort(bySort);
  }, [jobs, filter, verdict, next, q, sort]);
  const nCount = (k: DecisionKind) => jobs.filter((j) => j.check_result?.coverage?.decision.kind === k).length;

  return (
    <>
      <div>
        <h1>Your jobs</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {jobs.length} checked · <b className="v-apply">{vCount("apply")} apply</b> · <b className="v-stretch">{vCount("stretch")} stretch</b> ·{" "}
          {vCount("skip")} skip · {count("applied") + count("interview")} in progress · {count("offer")} offer{count("offer") === 1 ? "" : "s"}
          {staleCv > 0 && (
            <>
              {" "}
              · <span style={{ color: "var(--warn-ink)" }}>{staleCv} checked with a CV you&apos;ve since deleted</span>
            </>
          )}
        </p>
      </div>

      {jobs.length > 0 && cvs.length > 0 && <Recheck jobs={jobs} cvs={cvs} hasMaster={hasMaster} onOpen={onOpen} onRefresh={onRefresh} />}

      {due.length > 0 && (
        <div className="panel-warn">
          <b>Follow up today</b>
          <ul className="tight">
            {due.map((j) => (
              <li key={j.id}>
                <button onClick={() => onOpen(j.id)} style={{ all: "unset", cursor: "pointer", textDecoration: "underline" }}>
                  {j.title || "Untitled role"}
                  {j.company ? `, ${j.company}` : ""}
                </button>{" "}
                <span className="small">
                  (due {fmtDay(j.follow_up_at!)}
                  {j.applied_at ? `, applied ${fmtDay(j.applied_at)}` : ""})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {jobs.length > 0 && (
        <div className="jobs-tools">
          <div className="pipeline" role="group" aria-label="Filter by status">
            <button className="pill" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
              All <b>{jobs.length}</b>
            </button>
            {ORDER.filter((s) => STATUSES.includes(s)).map((s) => (
              <button key={s} className="pill" aria-pressed={filter === s} onClick={() => setFilter(s)}>
                {s} <b>{count(s)}</b>
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search role, company, place" aria-label="Search jobs" style={{ flex: "1 1 220px", maxWidth: 320 }} />
            <select value={verdict} onChange={(e) => setVerdict(e.target.value as Verdict | "all")} aria-label="Filter by verdict" style={{ width: "auto" }}>
              <option value="all">Any verdict</option>
              <option value="apply">Apply ({vCount("apply")})</option>
              <option value="stretch">Stretch ({vCount("stretch")})</option>
              <option value="skip">Skip ({vCount("skip")})</option>
            </select>
            {jobs.some((j) => j.check_result?.coverage) && (
              <select value={next} onChange={(e) => setNext(e.target.value as DecisionKind | "all")} aria-label="Filter by next step" style={{ width: "auto" }}>
                <option value="all">Any next step</option>
                {(Object.keys(NEXT) as DecisionKind[]).map((k) => (
                  <option key={k} value={k}>
                    {NEXT[k]} ({nCount(k)})
                  </option>
                ))}
              </select>
            )}
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort" style={{ width: "auto" }}>
              <option value="newest">Newest first</option>
              <option value="fit">Best fit first</option>
              <option value="follow">Follow-up date</option>
            </select>
          </div>
        </div>
      )}

      {jobs.length === 0 ? (
        <div className="card muted">No jobs yet. Check one on the Check tab.</div>
      ) : shown.length === 0 ? (
        <div className="card muted">No jobs match these filters.</div>
      ) : (
        <div className="scroll">
          <table className="t stack jobs">
            <thead>
              <tr>
                <th scope="col" style={{ width: "23%" }}>Role</th>
                <th scope="col" style={{ width: "19%" }}>Fit</th>
                <th scope="col" style={{ width: "26%" }}>Why</th>
                <th scope="col" style={{ width: "16%" }}>CV · model</th>
                <th scope="col" style={{ width: "16%" }}>Your progress</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((j) => {
                const r = j.check_result;
                const v = bestVerdict(j);
                const miss = mustMissing(j);
                const total = r ? r.counts.matched + r.counts.partial + r.counts.missing : 0;
                const running = tasks.find((x) => x.status === "running" && x.jobId === j.id);
                const notes = Object.keys(j.feedback?.rows ?? {}).length;
                return (
                  <tr key={j.id} className="click" onClick={() => onOpen(j.id)}>
                    <th scope="row">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpen(j.id);
                        }}
                        style={{ all: "unset", cursor: "pointer", fontWeight: 600 }}
                      >
                        {j.title || "Untitled role"}
                      </button>
                      <div className="muted small clamp1" title={[j.company, j.location].filter(Boolean).join(" · ")}>
                        {[j.company, j.location].filter(Boolean).join(" · ")}
                      </div>
                      <div className="small" style={{ marginTop: 2 }}>
                        {j.url && /^https?:\/\//i.test(j.url) ? (
                          <a href={j.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                            Open ad ↗
                          </a>
                        ) : (
                          <span style={{ color: "var(--warn-ink)" }}>No link saved</span>
                        )}
                        <span className="muted"> · {fmtDate(j.created_at)}</span>
                      </div>
                    </th>
                    <td data-l="Fit">
                      {running ? (
                        <span className="small">
                          <span className="spinner" /> {running.label}…
                        </span>
                      ) : v ? (
                        <>
                          <span className={`chip ${v}`}>{v}</span>
                          {j.my_verdict ? <span className="muted small"> yours</span> : j.feedback?.reassessed ? <span className="muted small"> with notes</span> : null}
                          {r && (
                            <span className="muted small">
                              {" "}
                              · {Math.round(r.verdict.confidence * 100)}%
                            </span>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                      {r?.coverage && !running && (
                        <div className="small" style={{ marginTop: 4 }}>
                          <span className={`next n-${r.coverage.decision.kind}`}>{NEXT[r.coverage.decision.kind]}</span>
                          {r.coverage.decision.cv_name && r.coverage.decision.kind !== "tailor" && <span className="muted"> {r.coverage.decision.cv_name}</span>}
                        </div>
                      )}
                      {r && total > 0 && (
                        <>
                          <div className="fitbar" aria-label={`${r.counts.matched} matched, ${r.counts.partial} partly, ${r.counts.missing} missing of ${total}`}>
                            <span style={{ width: `${(r.counts.matched / total) * 100}%` }} className="m" />
                            <span style={{ width: `${(r.counts.partial / total) * 100}%` }} className="p" />
                            <span style={{ width: `${(r.counts.missing / total) * 100}%` }} className="x" />
                          </div>
                          <div className="small muted">
                            {r.counts.matched} matched · {r.counts.partial} partly · {r.counts.missing} missing
                          </div>
                        </>
                      )}
                    </td>
                    <td data-l="Why">
                      {miss.length > 0 && (
                        <div className="small" style={{ color: "var(--warn-ink)" }}>
                          <b>Must-have missing:</b> {miss.slice(0, 2).join("; ")}
                          {miss.length > 2 ? ` (+${miss.length - 2})` : ""}
                        </div>
                      )}
                      <div className="small clamp3">{j.feedback?.reassessed?.verdict.summary ?? r?.verdict.summary}</div>
                    </td>
                    <td data-l="CV">
                      <CvUsed job={j} cvs={cvs} />
                      {j.model && <div className="muted small">{modelName(j.model)}</div>}
                    </td>
                    <td data-l="Progress">
                      <span className="chip neutral">{j.status}</span>
                      <div className="progress-marks small">
                        <Mark done={!!j.my_verdict} label={j.my_verdict ? `Your verdict: ${j.my_verdict}` : "Your verdict"} />
                        <Mark done={!!j.draft_result} label="Drafts" />
                        <Mark done={!!j.interview_result} label="Interview prep" />
                        {notes > 0 && <span className="muted">{notes} note{notes > 1 ? "s" : ""}</span>}
                      </div>
                      {j.follow_up_at && (
                        <div className="small" style={j.follow_up_at <= t ? { color: "var(--warn-ink)", fontWeight: 600 } : { color: "var(--muted)" }}>
                          Follow up {fmtDay(j.follow_up_at)}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Mark({ done, label }: { done: boolean; label: string }) {
  return (
    <span className={done ? "mark done" : "mark"} title={done ? `${label}: done` : `${label}: not yet`}>
      {done ? "✓" : "○"} {label.split(":")[0]}
    </span>
  );
}

function CvUsed({ job, cvs }: { job: Job; cvs: CvLite[] }) {
  const gone = cvs.length > 0 && !cvs.some((c) => c.id === job.cv_id);
  // A v4 report already names the CV to use, so the keyword hint is only for older reports.
  const tip = job.check_result && !job.check_result.coverage && cvs.length ? suggestCv(job.check_result.extract.requirements, cvs, gone ? null : job.cv_id) : null;
  return (
    <div className="small">
      <div>
        {job.cv_name ?? "Your CV at the time"}
        {gone && <span style={{ color: "var(--warn-ink)" }}> (since deleted)</span>}
      </div>
      {tip && (
        <div title={`Quick keyword estimate: ${tip.cv.name} mentions ${tip.covered} of ${tip.total} requirements${tip.usedCovered !== null ? `, the CV used ${tip.usedCovered}` : ""}. Re-run the check for a real answer across all your CVs.`}>
          <span style={{ color: "var(--accent-ink)", fontWeight: 600 }}>
            {gone ? "Re-run with" : "Try"} {tip.cv.name}
          </span>{" "}
          <span className="muted">
            {tip.covered}/{tip.total}
          </span>
        </div>
      )}
    </div>
  );
}

/** Re-check several jobs, each with the CV that fits it best, one after another. */
export function Recheck({ jobs, cvs, hasMaster, onOpen, onRefresh }: { jobs: Job[]; cvs: CvLite[]; hasMaster: boolean; onOpen: (id: string) => void; onRefresh?: () => void }) {
  const [open, setOpen] = useState(false);
  const plan = useMemo(() => planRechecks(jobs, cvs, hasMaster, PROMPT_VERSION), [jobs, cvs, hasMaster]);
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
  const due = plan.filter((p) => p.pick).length;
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
  if (!open && !run)
    return (
      <div className="recheck-bar">
        <span>
          {due > 0 ? (
            <>
              <b>{due} job{due === 1 ? "" : "s"}</b> would likely change with your current CVs, Career Master or the latest fit check.
            </>
          ) : (
            <>Your reports are up to date with your CVs, Career Master and the latest fit check.</>
          )}
        </span>
        <button className="btn" onClick={() => setOpen(true)}>
          Re-check with best CVs
        </button>
      </div>
    );

  return (
    <div className="card recheck">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ margin: 0 }}>Re-check with best CVs</h2>
        {!running && (
          <button className="linkish small" onClick={() => { setOpen(false); setRun(null); }}>
            Close
          </button>
        )}
      </div>
      <p className="muted small" style={{ margin: 0 }}>
        Each ticked job gets a full new fit check against all your CVs and your Career Master, and the check picks the CV that fits best (never
        LinkedIn). To force a CV, choose it. Your notes stay; drafts are cleared, since they were written from the old report. Jobs run one at a time on
        the server, about half a minute each: you can leave this page or close the tab, and Tasks shows progress.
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
                            <span className={`next n-${j.check_result.coverage.decision.kind}`}>{NEXT[j.check_result.coverage.decision.kind]}</span>{" "}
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
