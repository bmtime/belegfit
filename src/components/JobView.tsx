"use client";
import { useEffect, useState, type ReactNode } from "react";
import { cleanAdText } from "@/lib/extract-ad";
import { pickBaseCv, quickFit, type CvLite } from "@/lib/cv-fit";
import { supabase } from "@/lib/supabase-client";
import { excerpt, layoutSpans, locateInAd, type AdSpan } from "@/lib/ad-locate";
import type { VerdictValue } from "@/lib/schemas";
import { reqKey } from "@/lib/grounding";
import { counts } from "@/lib/schemas";
import type { Decision, DecisionKind, Strength } from "@/lib/coverage";
import { shortNames } from "@/lib/master";
import { MIGRATION_HINT } from "@/lib/runs";
import type { JobFeedback, Lint, MasterHint, MatchStatus, RowFeedback, TailorResult } from "@/lib/schemas";
import { STATUSES, type Job, type Run } from "@/lib/types";
import { AdjustPreview } from "./AdjustPreview";
import { AddToMaster } from "./AddToMaster";
import { DuplicateNotice } from "./Duplicates";
import { addDays, callApi, callJson, deleteJob, fmtDate, today, totalMs, updateJob } from "./api";
import { enqueue, queueAvailable, retryTask, track, useLastDone, useRunning, useTasks } from "./tasks";

const VERDICTS: VerdictValue[] = ["apply", "stretch", "skip"];

type JobTab = "report" | "cvs" | "apply" | "interview" | "ad";
const JOB_TABS: [JobTab, string][] = [
  ["report", "Fit report"],
  ["cvs", "Across your CVs"],
  ["apply", "Application"],
  ["interview", "Interview prep"],
  ["ad", "Ad and history"],
];

export function JobView({
  job,
  runs,
  onChange,
  onDeleted,
  allJobs,
  onOpenJob,
  onRefresh,
}: {
  job: Job;
  runs: Run[];
  onChange: (j: Job) => void;
  onDeleted: () => void;
  /** Your other jobs, to spot this one saved twice. */
  allJobs?: Job[];
  onOpenJob?: (id: string) => void;
  onRefresh?: () => void;
}) {
  const r = job.check_result;
  const [localBusy, setBusy] = useState<"" | "rerun" | "draft" | "interview" | "compare" | "reassess">("");
  // Still running from before you left the page? Keep its button busy.
  const running = useRunning(job.id);
  const [hasMaster, setHasMaster] = useState(false);
  useEffect(() => {
    supabase()
      .from("career_master")
      .select("user_id")
      .maybeSingle()
      .then(({ data }) => setHasMaster(!!data));
  }, []);
  const runningKind = running?.kind === "check" ? "rerun" : running?.kind;
  const busy = (localBusy || runningKind || "") as typeof localBusy;
  const lastTask = useTasks().find((t) => t.server && t.jobId === job.id && t.kind !== "compare-models");
  const [error, setError] = useState("");
  const [peek, setPeek] = useState<{ id: string; top: number; left: number; width: number; above: boolean } | null>(null);
  // The tab lives in the URL hash (#apply), so a reload or a shared link opens the same tab.
  const [tab, setTabState] = useState<JobTab>(() => {
    const h = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
    return (JOB_TABS.find(([id]) => id === h)?.[0] ?? "report") as JobTab;
  });
  const setTab = (t: JobTab) => {
    setTabState(t);
    history.replaceState(history.state, "", t === "report" ? window.location.pathname + window.location.search : `#${t}`);
  };
  const [activeMark, setActiveMark] = useState("");

  // The preview is placed with fixed coordinates, so hide it when the page moves.
  useEffect(() => {
    if (!peek) return;
    const hide = () => setPeek(null);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [peek]);

  useEffect(() => {
    if (tab !== "ad" || !activeMark) return;
    const el = document.querySelector(`mark[data-reqs~="${CSS.escape(activeMark)}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [tab, activeMark]);

  function showPeek(id: string, el: HTMLElement) {
    if (typeof window === "undefined" || !window.matchMedia("(hover: hover)").matches) return;
    const b = el.getBoundingClientRect();
    const width = Math.min(480, window.innerWidth - 32);
    const left = Math.max(16, Math.min(b.left, window.innerWidth - width - 16));
    const above = b.bottom + 220 > window.innerHeight && b.top > 240;
    setPeek({ id, top: above ? b.top - 8 : b.bottom + 8, left, width, above });
  }

  function openInAd(id: string) {
    setPeek(null);
    setActiveMark(id);
    setTab("ad");
  }

  const TASK = { rerun: "check", draft: "draft", interview: "interview", compare: "check", reassess: "reassess" } as const;
  const PATH = { rerun: "/api/check", draft: "/api/draft", interview: "/api/interview", compare: "/api/check", reassess: "/api/reassess" } as const;
  const LABEL = { rerun: "Fit check", draft: "Application drafts", interview: "Interview prep", compare: "Fit check", reassess: "Re-check with your notes" } as const;

  /** Adds the work to your queue on the server, so you can leave the page; falls back to running it directly before migration 007. */
  async function run(kind: "rerun" | "draft" | "interview" | "compare" | "reassess", body: Record<string, unknown>) {
    setBusy(kind);
    setError("");
    try {
      if (queueAvailable()) {
        await enqueue([{ kind: TASK[kind], label: LABEL[kind], detail: job.title ?? undefined, payload: body, jobId: job.id }]);
      } else {
        onChange((await track(LABEL[kind], callApi(PATH[kind], body), { detail: job.title ?? undefined, jobId: job.id, kind: TASK[kind] })).job);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }


  if (!r) return <div className="error">This job has no fit report yet.</div>;
  // The table shows what you need to bring; the job's duties are listed separately, folded.
  const reqs = r.extract.requirements.filter(counts);
  const duties = r.extract.requirements.filter((q) => q.type === "duty");
  const qualities = r.extract.requirements.filter((q) => q.type === "quality");
  const byId = new Map(r.matches.map((m) => [m.req_id, m]));
  const n = Math.max(reqs.length, 1);
  const canNote = "feedback" in job;
  const feedback: JobFeedback = job.feedback ?? { rows: {} };
  const reRows = new Map((feedback.reassessed?.rows ?? []).map((x) => [x.req_id, x]));
  // Ads saved before the HTML fix may still hold tags, so clean them for display.
  const adText = cleanAdText(job.ad);
  const spans = new Map<string, AdSpan | null>(reqs.map((q) => [q.id, locateInAd(adText, q.source, q.text)]));
  const peekReq = peek ? reqs.find((q) => q.id === peek.id) : undefined;
  const peekSpan = peek ? spans.get(peek.id) ?? null : null;

  // After a note went into your Career Master, the job's notes carry where it went.
  async function reloadJob() {
    const { data } = await supabase().from("jobs").select("*").eq("id", job.id).single();
    if (data) onChange(data as Job);
  }

  async function saveNote(reqText: string, note: RowFeedback | null) {
    const rows = { ...feedback.rows };
    // Editing a note keeps the record that it went into your Career Master.
    const before = rows[reqKey(reqText)];
    if (note) rows[reqKey(reqText)] = before?.in_master ? { ...note, in_master: before.in_master } : note;
    else delete rows[reqKey(reqText)];
    const next: JobFeedback = { ...feedback, rows };
    try {
      const saved = await updateJob(job.id, { feedback: next });
      onChange(saved);
      // "Let AI re-check" runs the re-check straight away, with all notes on this job.
      if (note?.mode === "ai") run("reassess", { jobId: job.id });
      else if (Object.keys(rows).length === 0) onChange(await updateJob(job.id, { feedback: { ...feedback, rows: {}, reassessed: null } }));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", justifyContent: "space-between", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="muted small">
            Checked {fmtDate(job.created_at)}
            {job.cv_name ? <> · report for <b>{job.cv_name}</b></> : null}
          </div>
          <h1>{job.title || r.extract.title || "Untitled role"}</h1>
          <div className="muted">{[job.company || r.extract.company, job.location || r.extract.location, r.extract.seniority].filter(Boolean).join(" · ")}</div>
          <AdLink job={job} onChange={onChange} />
        </div>
        <div className="btns">
          <button className="btn" disabled={!!busy} onClick={() => run("rerun", { ad: job.ad, url: job.url ?? undefined, jobId: job.id })}>
            {busy === "rerun" ? "Re-running…" : "Re-run check"}
          </button>
          <button
            className="btn"
            onClick={async () => {
              if (window.confirm("Delete this job and its report?")) {
                await deleteJob(job.id);
                onDeleted();
              }
            }}
          >
            Delete
          </button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}
      {lastTask?.status === "error" && (
        <div className="error">
          {lastTask.label} failed: {lastTask.error}{" "}
          <button className="linkish" onClick={() => retryTask(lastTask.id)}>
            Retry
          </button>
        </div>
      )}
      {lastTask && (lastTask.status === "queued" || lastTask.status === "running") && (
        <div className="panel-info small">
          <span className="spinner" /> {lastTask.label} {lastTask.status === "queued" ? "is waiting its turn" : "is running"} on the server. You can leave this page; it updates by itself when done.
        </div>
      )}

      {allJobs && onOpenJob && (
        <DuplicateNotice job={job} jobs={allJobs} onOpen={onOpenJob} onRemoved={onDeleted} onChanged={() => onRefresh?.()} />
      )}

      {r.injection && r.injection.length > 0 && (
        <details className="panel-warn small">
          <summary>
            <b>This ad contains text aimed at an AI, not at you.</b> Belegfit treated it as data and didn&apos;t follow it, but read the ad yourself
            before trusting the verdict.
          </summary>
          <ul className="tight">
            {r.injection.map((f, i) => (
              <li key={i}>{f.kind === "hidden_text" ? f.excerpt : <>&ldquo;{f.excerpt}&rdquo;</>}</li>
            ))}
          </ul>
        </details>
      )}

      <DecisionCard
        job={job}
        disabled={!!busy}
        onUse={(cvId) => run("rerun", { ad: job.ad, url: job.url ?? undefined, jobId: job.id, cvId })}
        onTailor={() => {
          setTab("cvs");
          setTimeout(() => document.getElementById("tailor")?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
        }}
      />

      <div className="row job-body">
        <div className="side">
          <div className="card">
            <div className="label">Agent&apos;s verdict</div>
            <div className={`verdict v-${r.verdict.verdict}`}>{r.verdict.verdict}</div>
            <p style={{ margin: 0 }}>{r.verdict.summary}</p>
            <div className="muted small">
              Confidence {Math.round(r.verdict.confidence * 100)}% · simple rule says <b>{r.rule_verdict}</b>
            </div>
            {r.master_rule_verdict && r.master_rule_verdict !== r.rule_verdict && (
              <div className="master-hint small">
                <b>With your Career Master: {r.master_rule_verdict}</b>
                <span>
                  Counting what your Master shows, the simple rule says <b>{r.master_rule_verdict}</b> instead of {r.rule_verdict}. This CV doesn&apos;t
                  show it all (see &ldquo;What to do&rdquo; and &ldquo;Across all your CVs&rdquo;).
                </span>
              </div>
            )}
            {(
              [
                ["Matched", r.counts.matched, "var(--accent)"],
                ["Partly matched", r.counts.partial, "var(--stretch)"],
                ["Missing", r.counts.missing, "var(--dark)"],
              ] as const
            ).map(([label, count, color]) => (
              <div key={label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{label}</span>
                  <b>{count}</b>
                </div>
                <div className="bar">
                  <div style={{ width: `${(count / n) * 100}%`, background: color }} />
                </div>
              </div>
            ))}
            {r.counts.downgraded > 0 && (
              <div className="small" style={{ color: "var(--warn-ink)" }}>
                {r.counts.downgraded} match{r.counts.downgraded > 1 ? "es" : ""} rejected: the quoted evidence isn&apos;t in your CV.
              </div>
            )}
          </div>

          {r.verdict.dont_claim.length > 0 && (
            <div className="panel-warn">
              <b>Don&apos;t claim</b>
              <ul className="tight small">{r.verdict.dont_claim.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          {r.verdict.questions_to_ask.length > 0 && (
            <div className="card">
              <b>Worth asking the recruiter</b>
              <ul className="tight small">{r.verdict.questions_to_ask.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}

          <MyVerdict job={job} onChange={onChange} />

          <div className="muted small">
            {job.model} · prompts {job.prompt_version} · {r.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s${t.retried ? " (retried)" : ""}`).join(" · ")} · total{" "}
            {(totalMs(r.trace) / 1000).toFixed(1)} s
          </div>
        </div>

        <div className="main">
          <nav className="tabbar" aria-label="Report sections">
            {JOB_TABS.map(([id, label]) => (
              <button key={id} aria-current={tab === id ? "page" : undefined} onClick={() => setTab(id)}>
                {label}
                {id === "apply" && job.draft_result && <span className="tab-dot" aria-label="done" />}
                {id === "interview" && job.interview_result && <span className="tab-dot" aria-label="done" />}
              </button>
            ))}
          </nav>
          {tab === "report" && (
          <>
          <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
            <h2>Requirement by requirement</h2>
            <a className="small" href="?tab=how#fit">How is this worked out?</a>
          </div>
          {hasMaster && !r.coverage && !r.trace.some((t) => t.step === "career master") && !r.master_hints && (
            <div className="panel-warn small">
              This report was made without your Career Master, so it only knows what this CV says. <b>Re-run check</b> to include the Master: it will show where the Master covers what the CV doesn&apos;t. An AI re-check with your notes also looks in the Master now.
            </div>
          )}
          <Reassessed job={job} busy={busy === "reassess"} onRetry={() => run("reassess", { jobId: job.id })} master={hasMaster ? reloadJob : null} />
          {!canNote && <div className="muted small">To add notes on requirements, {MIGRATION_HINT.charAt(0).toLowerCase() + MIGRATION_HINT.slice(1)}</div>}
          <div className="scroll">
            <table className="t stack">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "32%" }}>Requirement</th>
                  <th scope="col" style={{ width: "10%" }}>Type</th>
                  <th scope="col" style={{ width: "14%" }}>Status</th>
                  <th scope="col" style={{ width: "44%" }}>Evidence in your CV</th>
                </tr>
              </thead>
              <tbody>
                {reqs.map((q) => {
                  const m = byId.get(q.id);
                  return (
                    <tr
                      key={q.id}
                      className={peek?.id === q.id ? "row-peek" : undefined}
                      onMouseEnter={(e) => showPeek(q.id, e.currentTarget)}
                      onMouseLeave={() => setPeek(null)}
                    >
                      <th scope="row">
                        {q.text}
                        {q.level ? <span className="muted"> ({q.level})</span> : null}
                        <div>
                          {spans.get(q.id) ? (
                            <button type="button" className="linkish small row-action" onClick={() => openInAd(q.id)}>
                              Show in ad
                            </button>
                          ) : (
                            <span className="muted small">Not found in the ad text</span>
                          )}
                        </div>
                      </th>
                      <td data-l="Type">{q.type === "must" ? "Must" : "Nice"}</td>
                      <td data-l="Status">
                        <StatusCell
                          agent={(m?.status ?? "missing") as MatchStatus}
                          note={canNote ? feedback.rows[reqKey(q.text)] ?? null : null}
                          recheck={reRows.get(q.id) ?? null}
                        />
                      </td>
                      <td data-l="Evidence" className="evidence">
                        {m?.quote && m.status !== "missing" ? (
                          <>
                            &ldquo;{m.quote}&rdquo; <span className="muted">(line {m.cv_lines.join(", ")})</span>
                            <div className="muted small">{m.note}</div>
                          </>
                        ) : (
                          <span className={m?.downgraded ? "" : "muted"} style={m?.downgraded ? { color: "var(--warn-ink)" } : undefined}>
                            {m?.note || "Nothing found."}
                          </span>
                        )}
                        {(r.master_hints?.[q.id] ?? feedback.reassessed?.master?.[q.id]) && (
                          <MasterHintBox hint={(r.master_hints?.[q.id] ?? feedback.reassessed?.master?.[q.id])!} />
                        )}
                        {canNote && (
                          <RowNote
                            reqText={q.text}
                            current={feedback.rows[reqKey(q.text)] ?? null}
                            agentStatus={(m?.status ?? "missing") as MatchStatus}
                            recheck={reRows.get(q.id) ?? null}
                            rechecking={busy === "reassess"}
                            disabled={!!busy}
                            onSave={(note) => saveNote(q.text, note)}
                            master={hasMaster ? { jobId: job.id, onAdded: reloadJob } : null}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {qualities.length > 0 && (
            <details className="card duties">
              <summary>
                <b>Personal qualities they ask for</b> <span className="muted small">· {qualities.length} from the ad</span>
              </summary>
              <p className="muted small" style={{ margin: "6px 0" }}>
                A CV can&apos;t really prove these, so they don&apos;t decide the verdict. The interview judges them: interview prep gives you a question to show the most important one.
              </p>
              <ul className="tight small">
                {qualities.map((q) => (
                  <li key={q.id}>{q.text}</li>
                ))}
              </ul>
            </details>
          )}
          {duties.length > 0 && (
            <details className="card duties">
              <summary>
                <b>What you&apos;d do in this job</b> <span className="muted small">· {duties.length} dut{duties.length === 1 ? "y" : "ies"} from the ad</span>
              </summary>
              <p className="muted small" style={{ margin: "6px 0" }}>
                Tasks of the job, not requirements: they don&apos;t decide the verdict. Drafts and interview prep match them with your similar work.
              </p>
              <ul className="tight small">
                {duties.map((q) => (
                  <li key={q.id}>{q.text}</li>
                ))}
              </ul>
            </details>
          )}
          {peek && peekReq && (
            <div
              className="ad-peek"
              role="tooltip"
              style={{ top: peek.top, left: peek.left, width: peek.width, transform: peek.above ? "translateY(-100%)" : undefined }}
            >
              <div className="ad-peek-h">
                In the ad
                <span className="muted">
                  {peekSpan ? (peekSpan.how === "exact" ? " · the ad's own words" : " · closest passage, worded differently") : ""}
                </span>
              </div>
              {peekSpan ? (
                (() => {
                  const x = excerpt(adText, peekSpan);
                  return (
                    <div className="ad-peek-b">
                      {x.before}
                      <mark className={peekSpan.how === "closest" ? "closest" : undefined}>{x.hit}</mark>
                      {x.after}
                    </div>
                  );
                })()
              ) : (
                <div className="ad-peek-b muted">
                  This requirement couldn&apos;t be found in the ad text. The agent may have inferred it, so check the ad yourself.
                </div>
              )}
            </div>
          )}

          </>
          )}

          {tab === "cvs" && <Coverage job={job} disabled={!!busy} onUse={(cvId) => run("rerun", { ad: job.ad, url: job.url ?? undefined, jobId: job.id, cvId })} />}

          {tab === "apply" && <Drafts job={job} busy={busy === "draft"} disabled={!!busy} onDraft={(language) => run("draft", { jobId: job.id, language })} />}

          {tab === "interview" && <InterviewPrep job={job} busy={busy === "interview"} disabled={!!busy} onRun={() => run("interview", { jobId: job.id })} />}

          {tab === "ad" && (
            <>
              <div className="card">
                <h2>Original job ad</h2>
                <p className="muted small" style={{ margin: 0 }}>
                  Highlighted: where each requirement comes from. Dotted underline means the closest passage, because the ad words it differently.
                </p>
                <AdText ad={adText} items={reqs.map((q) => ({ id: q.id, label: q.text, span: spans.get(q.id) ?? null }))} active={activeMark} />
              </div>
              <History runs={runs} />
            </>
          )}
        </div>
      </div>
    </>
  );
}

function AdLink({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const [editing, setEditing] = useState(!job.url);
  const [value, setValue] = useState(job.url ?? "");
  const [msg, setMsg] = useState("");
  const safe = job.url && /^https?:\/\//i.test(job.url) ? job.url : null;

  async function save() {
    const v = value.trim();
    if (v && !/^https?:\/\/[^\s]+\.[^\s]+/i.test(v)) return setMsg("Paste a full link starting with https://");
    try {
      onChange(await updateJob(job.id, { url: v || null }));
      setEditing(!v);
      setMsg("");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  if (!editing && safe) {
    return (
      <div className="btns" style={{ alignItems: "center", marginTop: 8 }}>
        <a className="btn primary" href={safe} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
          Open ad to apply ↗
        </a>
        <button className="btn" onClick={() => setEditing(true)}>
          Change link
        </button>
        <span className="muted small" style={{ overflowWrap: "anywhere" }}>{new URL(safe).hostname}</span>
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8, maxWidth: 640 }}>
      {!job.url && <div className="small" style={{ color: "var(--warn-ink)" }}>No link saved for this ad. Add it so you can find it again to apply.</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <input type="url" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://… link to the job ad" style={{ flex: 1 }} aria-label="Link to the job ad" />
        <button className="btn primary" style={{ flex: "none" }} onClick={save}>
          Save link
        </button>
        {job.url && (
          <button className="btn" style={{ flex: "none" }} onClick={() => { setValue(job.url ?? ""); setEditing(false); setMsg(""); }}>
            Cancel
          </button>
        )}
      </div>
      {msg && <div className="small" style={{ color: "var(--warn-ink)" }}>{msg}</div>}
    </div>
  );
}

function MyVerdict({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const [verdict, setVerdict] = useState<VerdictValue | null>(job.my_verdict);
  const [reason, setReason] = useState(job.my_reason ?? "");
  const [msg, setMsg] = useState("");
  const migrated = "applied_at" in job;

  async function save(patch: Partial<Job>) {
    setMsg("Saving…");
    try {
      onChange(await updateJob(job.id, patch));
      setMsg("Saved.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  function setStatus(status: Job["status"]) {
    const patch: Partial<Job> = { status };
    // Moving to "applied" starts the follow-up clock, unless dates are set already.
    if (migrated && status === "applied") {
      const applied = job.applied_at ?? today();
      patch.applied_at = applied;
      patch.follow_up_at = job.follow_up_at ?? addDays(applied, 7);
    }
    if (migrated && (status === "rejected" || status === "offer" || status === "skipped")) patch.follow_up_at = null;
    save(patch);
  }

  return (
    <div className="card">
      <b>Your verdict</b>
      <div className="muted small">Decide before reading too much of the agent&apos;s view. This becomes your test set.</div>
      <div className="btns seg" role="radiogroup" aria-label="Your verdict">
        {VERDICTS.map((v) => (
          <button
            key={v}
            role="radio"
            aria-checked={verdict === v}
            className={`btn${verdict === v ? " primary" : ""}`}
            style={{ textTransform: "capitalize" }}
            onClick={() => setVerdict(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <label>
        Why, in one line
        <input id={`reason-${job.id}`} type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="btns" style={{ alignItems: "center" }}>
        <button className="btn primary" disabled={!verdict} onClick={() => save({ my_verdict: verdict, my_reason: reason || null })}>
          Save verdict
        </button>
      </div>

      <div style={{ borderTop: "1px solid var(--line2)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
        <b>Tracking</b>
        <label>
          Status
          <select value={job.status} onChange={(e) => setStatus(e.target.value as Job["status"])}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {migrated ? (
          <>
            <div className="row" style={{ gap: 12 }}>
              <label style={{ flex: "1 1 140px" }}>
                Applied on
                <input type="date" value={job.applied_at ?? ""} onChange={(e) => save({ applied_at: e.target.value || null })} />
              </label>
              <label style={{ flex: "1 1 140px" }}>
                Follow up on
                <input type="date" value={job.follow_up_at ?? ""} onChange={(e) => save({ follow_up_at: e.target.value || null })} />
              </label>
            </div>
            <Notes job={job} onSave={(notes) => save({ notes })} />
          </>
        ) : (
          <div className="muted small">{MIGRATION_HINT}</div>
        )}
      </div>
      {msg && <span className="muted small">{msg}</span>}
    </div>
  );
}

function Notes({ job, onSave }: { job: Job; onSave: (notes: string | null) => void }) {
  const [notes, setNotes] = useState(job.notes ?? "");
  return (
    <label>
      Notes
      <textarea
        id={`notes-${job.id}`}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => notes !== (job.notes ?? "") && onSave(notes || null)}
        style={{ minHeight: 90 }}
        placeholder="Recruiter name, salary range, who referred you…"
      />
    </label>
  );
}

function InterviewPrep({ job, busy, disabled, onRun }: { job: Job; busy: boolean; disabled: boolean; onRun: () => void }) {
  const r = job.interview_result;
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2>Interview prep</h2>
        <button className="btn primary" disabled={disabled} onClick={onRun}>
          {busy ? "Preparing…" : r ? "Prepare again" : "Prepare for interview"}
        </button>
      </div>
      {!r && <p className="muted" style={{ margin: 0 }}>Likely questions for this role, answers built from your CV, the gaps they&apos;ll probe, and questions to ask them.</p>}
      {r && (
        <>
          {r.bad_line_refs > 0 && (
            <div className="panel-warn small">{r.bad_line_refs} answer reference(s) point to CV lines that don&apos;t exist. Treat those answers with care.</div>
          )}
          <b>Likely questions</b>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <LintPanel lint={r.lint} />
            {r.interview.questions.map((q, i) => (
              <div key={i} style={{ border: "1px solid var(--line2)", borderRadius: 10 }}>
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  aria-expanded={open === i}
                  style={{ all: "unset", cursor: "pointer", display: "block", width: "100%", boxSizing: "border-box", padding: "12px 14px", fontWeight: 600 }}
                >
                  {q.question}
                </button>
                {open === i && (
                  <div style={{ padding: "0 14px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div className="muted small">{q.why}</div>
                    <ul className="tight">{q.answer_outline.map((a, j) => <li key={j}>{a}</li>)}</ul>
                    <div className="muted small">{q.cv_lines.length ? `From CV line ${q.cv_lines.join(", ")}` : "No direct CV evidence"}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
          {r.interview.weak_spots.length > 0 && (
            <div className="panel-warn">
              <b>They will probe</b>
              <ul className="tight small">
                {r.interview.weak_spots.map((w, i) => (
                  <li key={i}>
                    <b>{w.topic}:</b> {w.how_to_answer}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <b>Ask them</b>
          <ul className="tight">{r.interview.ask_them.map((a, i) => <li key={i}>{a}</li>)}</ul>
          <div className="muted small">{r.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s · ${t.model}`).join(" · ")}</div>
        </>
      )}
    </div>
  );
}

/** The status shown in a row: yours if you set it, the AI's re-check if you asked for one, else the first check's. */
function StatusCell({ agent, note, recheck }: { agent: MatchStatus; note: RowFeedback | null; recheck: { status: MatchStatus } | null }) {
  const now = note?.mode === "manual" && note.status ? note.status : note?.mode === "ai" && recheck ? recheck.status : agent;
  const by = note?.mode === "manual" && note.status ? "you" : note?.mode === "ai" && recheck ? "AI re-check" : null;
  if (!by || now === agent) {
    return (
      <>
        <span className={`chip ${agent}`}>{agent}</span>
        {by && <div className="muted small" style={{ marginTop: 4 }}>confirmed by {by}</div>}
      </>
    );
  }
  return (
    <>
      <span className={`chip ${now}`}>{now}</span>
      <div className="muted small" style={{ marginTop: 4 }}>
        was <s>{agent}</s> · by {by}
      </div>
    </>
  );
}

function RowNote({
  reqText,
  current,
  agentStatus,
  recheck,
  rechecking,
  disabled,
  onSave,
  master,
}: {
  reqText: string;
  current: RowFeedback | null;
  agentStatus: MatchStatus;
  recheck: { status: MatchStatus; reason: string } | null;
  rechecking: boolean;
  disabled: boolean;
  onSave: (note: RowFeedback | null) => void;
  /** Set when you have a Career Master: the note can be added to it. */
  master: { jobId: string; onAdded: () => void } | null;
}) {
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState(current?.comment ?? "");
  const [status, setStatus] = useState<MatchStatus | "">(current?.status ?? "");

  if (editing) {
    return (
      <div className="note-box">
        <label className="small">
          Your note
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            style={{ minHeight: 80, fontSize: 15 }}
            placeholder="What the CV doesn't say, e.g. “My Intelligent Systems major was mostly machine learning and data mining.”"
            autoFocus
          />
        </label>
        <label className="small">
          You&apos;d rate it <span className="muted" style={{ fontWeight: 400 }}>(needed for &ldquo;Set it myself&rdquo;)</span>
          <select value={status} onChange={(e) => setStatus(e.target.value as MatchStatus | "")}>
            <option value="">No opinion</option>
            <option value="matched">matched</option>
            <option value="partial">partial</option>
            <option value="missing">missing</option>
          </select>
        </label>
        <div className="btns">
          <button
            className="btn primary"
            disabled={!comment.trim()}
            title="The AI looks at your note and decides the status, and updates the overall verdict."
            onClick={() => {
              setEditing(false);
              onSave({ req_text: reqText, comment: comment.trim(), status: status || null, mode: "ai", at: new Date().toISOString() });
            }}
          >
            Let AI re-check
          </button>
          <button
            className="btn"
            disabled={!status}
            title="Your rating is used as it is. No AI call."
            onClick={() => {
              setEditing(false);
              onSave({ req_text: reqText, comment: comment.trim(), status: status || null, mode: "manual", at: new Date().toISOString() });
            }}
          >
            Set it myself
          </button>
          <button className="btn" onClick={() => { setEditing(false); setComment(current?.comment ?? ""); setStatus(current?.status ?? ""); }}>
            Cancel
          </button>
          {current && (
            <button className="btn" onClick={() => { setEditing(false); setComment(""); setStatus(""); onSave(null); }}>
              Remove note
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!current) {
    return (
      <div style={{ marginTop: 6 }}>
        <button className="linkish small row-action" disabled={disabled} onClick={() => setEditing(true)}>
          + Add a note
        </button>
      </div>
    );
  }

  return (
    <div className="note-box">
      <div className="small">
        <b>Your note:</b> {current.comment || <span className="muted">no comment</span>}
        {current.status && current.status !== agentStatus && (
          <>
            {" "}· you&apos;d rate it <span className={`chip ${current.status}`}>{current.status}</span>
          </>
        )}
      </div>
      <div className="small">
        {current.mode === "manual" ? (
          <span className="muted">Set by you, no AI re-check.</span>
        ) : rechecking ? (
          <span className="muted">AI is re-checking…</span>
        ) : recheck ? (
          <>
            <b>AI re-check:</b> <span className={`chip ${recheck.status}`}>{recheck.status}</span> {recheck.reason}
          </>
        ) : null}
      </div>
      <div className="note-actions">
        <button className="linkish small" disabled={disabled} onClick={() => setEditing(true)}>
          Edit note
        </button>
        {master && current.comment && <AddToMaster jobId={master.jobId} reqKey={reqKey(reqText)} note={current} disabled={disabled} onAdded={master.onAdded} />}
      </div>
    </div>
  );
}

function Reassessed({ job, busy, onRetry, master }: { job: Job; busy: boolean; onRetry: () => void; master: (() => void) | null }) {
  const fb = job.feedback;
  const r = fb?.reassessed;
  const notes = Object.values(fb?.rows ?? {});
  if (notes.length === 0) return null;
  const first = job.check_result!.verdict.verdict;
  // Notes on rows the CV didn't fully cover are things worth adding to the CV.
  const statusByKey = new Map(job.check_result!.extract.requirements.map((q) => [reqKey(q.text), job.check_result!.matches.find((m) => m.req_id === q.id)?.status]));
  const toAdd = notes.filter((n) => n.comment && statusByKey.get(reqKey(n.req_text)) !== "matched");
  const changed = !!r && r.verdict.verdict !== first;
  return (
    <details className="card notes-check" open={changed || busy}>
      <summary>
        <span>
          <b>With your {notes.length} note{notes.length > 1 ? "s" : ""}:</b>{" "}
          {r ? (
            <>
              <span className={`chip ${r.verdict.verdict}`}>{r.verdict.verdict}</span>{" "}
              <span className="muted small">{changed ? `was ${first} before your notes` : "same as before"}</span>
            </>
          ) : busy ? (
            <span className="muted small">re-checking…</span>
          ) : (
            <span className="muted small">not re-checked yet</span>
          )}
          {toAdd.length > 0 && <span className="muted small"> · {toAdd.length} worth adding to your CV</span>}
        </span>
        <button
          className="btn sm"
          onClick={(e) => {
            e.preventDefault();
            onRetry();
          }}
          disabled={busy}
        >
          {busy ? "Re-checking…" : r ? "Re-check again" : "Re-check with notes"}
        </button>
      </summary>
      {r && (
        <>
          <p style={{ margin: 0 }}>{r.verdict.summary}</p>
          {r.verdict.dont_claim.length > 0 && <ul className="tight small">{r.verdict.dont_claim.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </>
      )}
      {toAdd.length > 0 && (
        <div className="small" style={{ borderTop: "1px solid var(--line2)", paddingTop: 10 }}>
          <b>Worth adding to your CV:</b> employers can&apos;t see your notes, only your CV. Consider a line covering:
          <ul className="tight" style={{ marginTop: 4 }}>
            {toAdd.map((n) => (
              <li key={n.req_text}>
                {n.comment}
                {master && (
                  <div>
                    <AddToMaster jobId={job.id} reqKey={reqKey(n.req_text)} note={n} onAdded={master} />
                  </div>
                )}
              </li>
            ))}
          </ul>
          {master && <div className="muted">Adding a note to your Career Master lets every future check use it, for any job.</div>}
        </div>
      )}
      <div className="muted small">The agent&apos;s first verdict stays as it was, so Evals still measures it fairly.</div>
    </details>
  );
}

function History({ runs }: { runs: Run[] }) {
  if (runs.length === 0) return null;
  return (
    <details className="card">
      <summary style={{ cursor: "pointer", fontWeight: 500 }}>Run history ({runs.length})</summary>
      <div className="scroll">
        <table className="t stack">
          <thead>
            <tr>
              <th scope="col" style={{ width: "26%" }}>When</th>
              <th scope="col" style={{ width: "16%" }}>Step</th>
              <th scope="col" style={{ width: "34%" }}>Model · prompts</th>
              <th scope="col" style={{ width: "12%" }}>Verdict</th>
              <th scope="col" style={{ width: "12%" }}>Time</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td data-l="When">{new Date(r.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                <td data-l="Step">{r.kind}</td>
                <td data-l="Model">{r.model} · {r.prompt_version}</td>
                <td data-l="Verdict">{r.agent_verdict ? <span className={`chip ${r.agent_verdict}`}>{r.agent_verdict}</span> : "—"}</td>
                <td data-l="Time">{r.total_ms ? `${(r.total_ms / 1000).toFixed(1)} s` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Drafts({ job, busy, disabled, onDraft }: { job: Job; busy: boolean; disabled: boolean; onDraft: (language: string) => void }) {
  const [language, setLanguage] = useState(job.draft_result?.language ?? "English");
  const [copied, setCopied] = useState("");
  const d = job.draft_result;

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      setCopied("Copy failed");
    }
  }

  return (
    <div className="card">
      <div className="section-head">
        <h2>Application drafts</h2>
        <div className="section-actions">
          <label className="inline-field small">
            Letter in
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {["English", "German", "French", "Italian"].map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <button className="btn primary" disabled={disabled} onClick={() => onDraft(language)}>
            {busy ? "Writing…" : d ? "Write again" : "Draft application"}
          </button>
        </div>
      </div>

      {!d && <p className="muted" style={{ margin: 0 }}>Writes CV bullets and a cover letter from the fit report&apos;s evidence, then a second pass checks them against your CV.</p>}

      {d && (
        <>
          {d.factcheck.unsupported.length > 0 || d.bad_line_refs > 0 ? (
            <div className="panel-warn">
              <b>Check before you send</b>
              <ul className="tight small">
                {d.factcheck.unsupported.map((u, i) => (
                  <li key={i}>
                    &ldquo;{u.claim}&rdquo;: {u.reason}
                  </li>
                ))}
                {d.bad_line_refs > 0 && <li>{d.bad_line_refs} bullet reference(s) point to CV lines that don&apos;t exist.</li>}
              </ul>
            </div>
          ) : (
            <div className="small" style={{ color: "var(--accent-ink)" }}>
              Fact check found no claims that your CV doesn&apos;t support.
            </div>
          )}

          <LintPanel lint={d.lint} />
          <b>CV bullets</b>
          <ul className="tight">
            {d.draft.bullets.map((b, i) => (
              <li key={i}>
                {b.text}
                <div className="muted small">
                  {b.cv_lines.length > 0 && <>From CV line {b.cv_lines.join(", ")} · </>}
                  for &ldquo;{b.targets}&rdquo;
                </div>
                {(b.master_lines?.length ?? 0) > 0 && (
                  <div className="small" style={{ color: "var(--ok-ink)" }}>
                    Uses facts from your Career Master{b.cv_lines.length ? "" : " only"}: add this point to the CV you send.
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="btns">
            <button className="btn" onClick={() => copy("Bullets copied", d.draft.bullets.map((b) => `• ${b.text}`).join("\n"))}>
              Copy bullets
            </button>
          </div>

          <b>Cover letter ({d.language})</b>
          <div className="letter">{d.draft.letter}</div>
          <div className="btns" style={{ alignItems: "center" }}>
            <button className="btn" onClick={() => copy("Letter copied", d.draft.letter)}>
              Copy letter
            </button>
            <span className="muted small">
              {copied} · {d.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s`).join(" · ")}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

function AdText({ ad, items, active }: { ad: string; items: { id: string; label: string; span: AdSpan | null }[]; active: string }) {
  const placed = layoutSpans(items.filter((i): i is { id: string; label: string; span: AdSpan } => !!i.span));
  // A requirement whose passage overlaps another one scrolls to that shared mark.
  const markFor = new Map<string, string>();
  for (const it of items) {
    if (!it.span) continue;
    const host = placed.find((p) => it.span!.start < p.span.end && it.span!.end > p.span.start);
    if (host) markFor.set(it.id, host.id);
  }
  const activeHost = markFor.get(active) ?? "";
  const parts: ReactNode[] = [];
  let pos = 0;
  for (const p of placed) {
    if (p.span.start > pos) parts.push(ad.slice(pos, p.span.start));
    const shared = items.filter((i) => markFor.get(i.id) === p.id);
    parts.push(
      <mark
        key={p.id}
        data-reqs={shared.map((i) => i.id).join(" ")}
        title={shared.map((i) => i.label).join("\n")}
        className={[p.span.how === "closest" ? "closest" : "", activeHost === p.id ? "active" : ""].join(" ").trim() || undefined}
      >
        {ad.slice(p.span.start, p.span.end)}
      </mark>,
    );
    pos = p.span.end;
  }
  parts.push(ad.slice(pos));
  return <div className="letter small ad-text">{parts}</div>;
}

function MasterHintBox({ hint }: { hint: MasterHint }) {
  return (
    <div className="master-hint small">
      <b>In your Career Master</b>
      {hint.item ? <span className="muted"> · {hint.item}</span> : null}
      <div>&ldquo;{hint.quote}&rdquo;</div>
      <div className="muted">
        {hint.status === "matched" ? "Covers this requirement" : "Partly covers it"}, but this CV doesn&apos;t say so. Worth adding to the CV you send, in the Master&apos;s wording.
      </div>
    </div>
  );
}

function LintPanel({ lint }: { lint?: Lint[] }) {
  if (!lint) return null;
  if (!lint.length) return <div className="small" style={{ color: "var(--accent-ink)" }}>Wording check: nothing against your Career Master&apos;s rules.</div>;
  return (
    <div className="panel-warn">
      <b>Your wording rules</b>
      <ul className="tight small">
        {lint.map((x, i) => (
          <li key={i}>
            {x.where}: <b>&ldquo;{x.match}&rdquo;</b> in &ldquo;{x.excerpt}&rdquo;. {x.reason}
            {x.instead ? ` Instead: ${x.instead}.` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tailor({ job, cvs, quickTop, disabled, onUse }: { job: Job; cvs: CvLite[] | null; quickTop: number; disabled: boolean; onUse: (cvId: string) => void }) {
  const running = useRunning(job.id, "tailor");
  const [base, setBase] = useState<string>("");
  const [changing, setChanging] = useState(false);
  const pick = cvs ? pickBaseCv(job.check_result?.extract.requirements ?? [], cvs, job.cv_compare, job.check_result?.coverage) : null;
  const startName = cvs?.find((c) => c.id === base)?.name ?? pick?.cv.name;
  const [direct, setDirect] = useState<{ cv: { id: string; name: string }; result: TailorResult } | null>(null);
  // The result of the newest tailored CV for this job, from the queue (it survives a reload).
  const last = useLastDone(job.id, "tailor");
  const res = direct ?? ((last?.result as { cv: { id: string; name: string }; result: TailorResult } | undefined) ?? null);
  const [error, setError] = useState("");
  const covers = job.cv_compare?.master_covers ?? [];
  const bestVerdict = job.cv_compare?.results.map((x) => x.verdict).sort((a, b) => ({ apply: 0, stretch: 1, skip: 2 })[a] - ({ apply: 0, stretch: 1, skip: 2 })[b])[0];
  const decided = job.check_result?.coverage?.decision.kind;
  const weak = decided ? decided === "tailor" : covers.length > 0 || (bestVerdict ? bestVerdict !== "apply" : quickTop < 0.6 || job.agent_verdict !== "apply");

  async function make() {
    setError("");
    setDirect(null);
    try {
      if (queueAvailable()) {
        await enqueue([{ kind: "tailor", label: "Tailored CV", detail: job.title ?? undefined, payload: { jobId: job.id, baseCvId: base || undefined }, jobId: job.id }]);
        return;
      }
      const r = await track(
        "Tailored CV",
        callJson<{ cv: { id: string; name: string }; result: TailorResult }>("/api/tailor", { jobId: job.id, baseCvId: base || undefined }),
        { detail: job.title ?? undefined, jobId: job.id, kind: "tailor" },
      );
      setDirect(r);
    } catch (e) {
      setError((e as Error).message);
    }
  }


  return (
    <div className={weak ? "tailor weak" : "tailor"}>
      <b>{weak ? "None of your CVs tells this job's story well" : "A CV made for this job"}</b>
      {covers.length > 0 ? (
        <div className="small">
          Your Career Master covers {covers.length} requirement{covers.length > 1 ? "s" : ""} that none of your CVs does:{" "}
          {covers.slice(0, 3).map((c) => c.requirement).join("; ")}
          {covers.length > 3 ? ` (+${covers.length - 3})` : ""}.
        </div>
      ) : (
        <div className="small muted">
          Builds a new CV for this job from your Career Master and the best lines of all your CVs, starting from the CV that fits best. Useful when
          the job&apos;s title or focus differs from your role CVs.
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className={weak ? "btn primary" : "btn"} disabled={disabled || !!running} onClick={make}>
          {running ? (running.status === "queued" ? "Waiting in the queue…" : "Writing… about a minute") : "Create a tailored CV"}
        </button>
        {startName && (
          <span className="small muted">
            Starts from <b>{startName}</b>
            {!base && pick ? ` (${pick.why})` : ""}, using content from all your CVs and your Master.{" "}
            {!changing && (
              <button className="linkish small" onClick={() => setChanging(true)}>
                Change
              </button>
            )}
          </span>
        )}
      </div>
      {changing && (
        <label className="small" style={{ flexDirection: "row", alignItems: "center", gap: 6, fontWeight: 400 }}>
          Start from
          <select value={base} onChange={(e) => setBase(e.target.value)} style={{ width: "auto" }}>
            <option value="">{pick ? `${pick.cv.name} (recommended)` : "the closest CV"}</option>
            {(cvs ?? [])
              .filter((c) => c.id !== pick?.cv.id)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {/linkedin/i.test(c.name) ? " (not recommended: lists every earlier role)" : ""}
                </option>
              ))}
          </select>
          <span className="muted">Sets the structure: section order, headings, competency groups.</span>
        </label>
      )}
      {error && <div className="error">{error}</div>}
      {res && (
        <div className="card" style={{ margin: 0 }}>
          <div>
            Saved as <b>{res.cv.name}</b> in My CV, not as your default.
          </div>
          {res.result.issues.length === 0 ? (
            <div className="small" style={{ color: "var(--ok-ink)" }}>
              Every line cites your own material, every specific term is in your Master or CVs, and your wording rules hold. Read it through anyway.
            </div>
          ) : (
            <details className="panel-warn" open>
              <summary style={{ cursor: "pointer", fontWeight: 600 }}>
                {res.result.issues.length} thing{res.result.issues.length > 1 ? "s" : ""} to check before you use it
              </summary>
              <ul className="tight small">
                {res.result.issues.map((x, i) => (
                  <li key={i}>
                    {x.line ? `Line ${x.line}: ` : ""}&ldquo;{x.text.slice(0, 120)}&rdquo;. {x.problem}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <div className="btns">
            <button className="btn primary" disabled={disabled} onClick={() => onUse(res.cv.id)}>
              Re-run this job with it
            </button>
            <a className="btn" href="?tab=cv">
              Open in My CV
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

const KIND_TITLE: Record<DecisionKind, (d: Decision, potential: string) => string> = {
  send: (d) => `Send ${d.cv_name}`,
  adjust: (d) => `Add ${d.add.filter((a) => a.type === "must").length || d.add.length} point${(d.add.filter((a) => a.type === "must").length || d.add.length) === 1 ? "" : "s"} to ${d.cv_name}, then send it`,
  tailor: () => "Make a CV for this job",
  no_tailor: (_d, p) => (p === "skip" ? "Don't tailor: key must-haves are missing" : "Don't tailor: it's a stretch"),
};

/** v4: one clear answer per job, from all your CVs and your Career Master. */
function DecisionCard({ job, disabled, onUse, onTailor }: { job: Job; disabled: boolean; onUse: (cvId: string) => void; onTailor: () => void }) {
  const c = job.check_result?.coverage;
  const [copied, setCopied] = useState<string | null>(null);
  if (!c) return null;
  const d = c.decision;
  const reportOther = d.cv_id && job.cv_id && d.cv_id !== job.cv_id;
  async function copy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied("failed");
    }
  }
  return (
    <div className={`card decision d-${d.kind}`}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <div className="label">What to do</div>
        <a className="small" href="?tab=how#decide">How is this decided?</a>
      </div>
      <div className="decision-h">{KIND_TITLE[d.kind](d, c.potential)}</div>
      <p style={{ margin: 0 }}>{d.why}</p>

      {d.kind === "adjust" && d.add.length > 0 && (
        <ol className="adds">
          {d.add.map((a) => (
            <li key={a.req_id}>
              <div>
                <b>{a.requirement}</b> <span className="muted small">· {a.type === "must" ? "must-have" : "nice to have"}, {a.now === "partial" ? "only partly" : "not"} in this CV</span>
              </div>
              <div className="add-line">
                <span>&ldquo;{a.text}&rdquo;</span>
                <button className="linkish small" onClick={() => copy(a.req_id, a.text)}>
                  {copied === a.req_id ? "Copied" : "Copy"}
                </button>
              </div>
              <div className="muted small">From your {a.from_name}. Reword it to fit the CV; keep the facts.</div>
            </li>
          ))}
        </ol>
      )}
      {d.kind === "adjust" && d.add.length > 0 && d.cv_id && <AdjustPreview key={job.id} jobId={job.id} cvName={d.cv_name} editHref={`?tab=cv&cv=${d.cv_id}`} disabled={disabled} onRecheck={onUse} />}
      {d.kind === "no_tailor" && d.gaps.length > 0 && (
        <div className="small">
          <b>Nothing of yours covers:</b>
          <ul className="tight">{d.gaps.slice(0, 5).map((g) => <li key={g}>{g}</li>)}</ul>
        </div>
      )}

      <div className="btns">
        {d.kind === "tailor" && (
          <button className="btn primary" onClick={onTailor}>
            Create a tailored CV
          </button>
        )}
        {d.cv_id && d.kind !== "tailor" && d.kind !== "adjust" && (
          <a className="btn" href={`?tab=cv&cv=${d.cv_id}`}>
            Open {d.cv_name}
          </a>
        )}
        {reportOther && (
          <button className="btn" disabled={disabled} onClick={() => onUse(d.cv_id!)}>
            Write this report for {d.cv_name}
          </button>
        )}
      </div>
      <div className="muted small">
        With everything you have, the simple rule says <b>{c.potential}</b>.{" "}
        {job.cv_name ? (
          <>
            The report below is for <b>{job.cv_name}</b>.
          </>
        ) : null}
      </div>
    </div>
  );
}

const Dot = ({ s }: { s: Strength }) => <span className={`dot d-${s}`} aria-label={s} />;

/** Each requirement against each CV, your LinkedIn and your Career Master. */
function Coverage({ job, disabled, onUse }: { job: Job; disabled: boolean; onUse: (cvId: string) => void }) {
  const r = job.check_result!;
  const c = r.coverage;
  const [cvs, setCvs] = useState<CvLite[] | null>(null);
  useEffect(() => {
    supabase()
      .from("cvs")
      .select("id, name, text")
      .then(({ data }) => setCvs(((data ?? []) as CvLite[]).filter((x) => x.text.trim())));
  }, []);
  const reqs = r.extract.requirements.filter(counts);
  const gone = !!job.cv_name && cvs !== null && !cvs.some((x) => x.id === job.cv_id);
  const names = c ? shortNames(c.docs.map((d) => d.name)) : [];
  return (
    <div className="card" id="across">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2>Across all your CVs</h2>
        {c && (
          <span className="muted small dot-legend">
            <Dot s="matched" /> matched <Dot s="partial" /> partly <Dot s="missing" /> missing · hover a dot for the line
          </span>
        )}
      </div>
      {gone && (
        <div className="panel-warn small">
          This report used <b>{job.cv_name}</b>, which has since been deleted. Re-run the check.
        </div>
      )}
      {!c ? (
        <p className="muted small" style={{ margin: 0 }}>
          This report was made before the check looked at all your CVs and your Career Master together. <b>Re-run check</b> to see how each CV covers
          this job and what to do.
        </p>
      ) : (
        <div className="scroll">
          <table className="t coverage">
            <thead>
              <tr>
                <th scope="col">Requirement</th>
                {c.docs.map((d, i) => (
                  <th key={d.id} scope="col" className={`cov-h${d.id === job.cv_id ? " cov-used" : ""}${d.id === c.decision.cv_id ? " cov-pick" : ""}`} title={d.name}>
                    <span>{names[i]}</span>
                    {d.kind !== "master" && <span className={`chip ${c.verdicts[d.id]}`}>{c.verdicts[d.id]}</span>}
                    {!d.sendable && d.kind !== "master" && <span className="muted">reference</span>}
                  </th>
                ))}
                <th scope="col" className="cov-h cov-all">
                  <span>Everything</span>
                  <span className={`chip ${c.potential}`}>{c.potential}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {reqs.map((q) => {
                const row = c.rows.find((x) => x.req_id === q.id);
                return (
                  <tr key={q.id}>
                    <th scope="row">
                      {q.text}
                      <span className="muted small"> · {q.type === "must" ? "must" : "nice"}</span>
                    </th>
                    {c.docs.map((d) => {
                      const s = row?.by[d.id] ?? "missing";
                      const ev = row?.evidence.find((e) => e.docs.includes(d.id));
                      return (
                        <td key={d.id} className={`cov s-${s}${d.id === job.cv_id ? " cov-used" : ""}`} title={ev ? `${d.name}: “${ev.text}”` : `${d.name}: nothing found`}>
                          <Dot s={s} />
                        </td>
                      );
                    })}
                    <td className={`cov s-${row?.potential ?? "missing"} cov-all`}>
                      <Dot s={row?.potential ?? "missing"} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {c && c.rejected > 0 && <div className="muted small">{c.rejected} quote{c.rejected > 1 ? "s" : ""} from the AI didn&apos;t match your text and {c.rejected > 1 ? "were" : "was"} dropped.</div>}
      <div id="tailor">
        <Tailor job={job} cvs={cvs} quickTop={1} disabled={disabled} onUse={onUse} />
      </div>
    </div>
  );
}
