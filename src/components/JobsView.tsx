"use client";
import { useEffect, useMemo, useState } from "react";
import { suggestCv, type CvLite } from "@/lib/cv-fit";
import { reqKey } from "@/lib/grounding";
import { supabase } from "@/lib/supabase-client";
import { STATUSES, type Job, type JobStatus } from "@/lib/types";
import { fmtDate, fmtDay, today } from "./api";
import { useTasks } from "./tasks";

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

const modelName = (m: string | null) => (m ? m.replace(/^(azure|gemini|ollama):/, "") : "");

export function JobsView({ jobs, onOpen }: { jobs: Job[]; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState<JobStatus | "all">("all");
  const [verdict, setVerdict] = useState<Verdict | "all">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const [cvs, setCvs] = useState<CvLite[]>([]);
  const tasks = useTasks();
  useEffect(() => {
    supabase()
      .from("cvs")
      .select("id, name, text")
      .then(({ data }) => setCvs(((data ?? []) as CvLite[]).filter((c) => c.text.trim())));
  }, []);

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
  }, [jobs, filter, verdict, q, sort]);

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
  const tip = job.check_result && cvs.length ? suggestCv(job.check_result.extract.requirements, cvs, gone ? null : job.cv_id) : null;
  return (
    <div className="small">
      <div>
        {job.cv_name ?? "Your CV at the time"}
        {gone && <span style={{ color: "var(--warn-ink)" }}> (since deleted)</span>}
      </div>
      {tip && (
        <div title={`Quick keyword estimate: ${tip.cv.name} mentions ${tip.covered} of ${tip.total} requirements${tip.usedCovered !== null ? `, the CV used ${tip.usedCovered}` : ""}. Open the job and use Compare my CVs for a real check.`}>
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
