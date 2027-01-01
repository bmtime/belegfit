"use client";
import { useEffect, useState } from "react";
import { suggestCv, type CvLite } from "@/lib/cv-fit";
import { supabase } from "@/lib/supabase-client";
import { STATUSES, type Job, type JobStatus } from "@/lib/types";
import { fmtDate, fmtDay, today } from "./api";

const ORDER: JobStatus[] = ["saved", "applied", "interview", "offer", "rejected", "skipped"];

export function JobsView({ jobs, onOpen }: { jobs: Job[]; onOpen: (id: string) => void }) {
  const [filter, setFilter] = useState<JobStatus | "all">("all");
  const [cvs, setCvs] = useState<CvLite[]>([]);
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
  const shown = filter === "all" ? jobs : jobs.filter((j) => j.status === filter);
  const count = (s: JobStatus) => jobs.filter((j) => j.status === s).length;

  return (
    <>
      <div>
        <h1>Your jobs</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {jobs.length} checked · {count("applied") + count("interview")} in progress · {count("offer")} offer{count("offer") === 1 ? "" : "s"}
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
      )}

      {jobs.length === 0 ? (
        <div className="card muted">No jobs yet. Check one on the Check tab.</div>
      ) : shown.length === 0 ? (
        <div className="card muted">No jobs with this status.</div>
      ) : (
        <div className="scroll">
          <table className="t stack">
            <thead>
              <tr>
                <th scope="col" style={{ width: "32%" }}>Role</th>
                <th scope="col" style={{ width: "18%" }}>Agent · CV used</th>
                <th scope="col" style={{ width: "12%" }}>You</th>
                <th scope="col" style={{ width: "14%" }}>Status</th>
                <th scope="col" style={{ width: "12%" }}>Checked</th>
                <th scope="col" style={{ width: "12%" }}>Follow up</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((j) => (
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
                    <div className="muted small">{[j.company, j.location].filter(Boolean).join(" · ")}</div>
                    <div className="small" style={{ marginTop: 2 }}>
                      {j.url && /^https?:\/\//i.test(j.url) ? (
                        <a href={j.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>
                          Open ad ↗
                        </a>
                      ) : (
                        <span style={{ color: "var(--warn-ink)" }}>No link saved</span>
                      )}
                    </div>
                  </th>
                  <td data-l="Agent">
                    {j.agent_verdict ? <span className={`chip ${j.agent_verdict}`}>{j.agent_verdict}</span> : "—"}
                    <CvUsed job={j} cvs={cvs} />
                  </td>
                  <td data-l="You">{j.my_verdict ? <span className={`chip ${j.my_verdict}`}>{j.my_verdict}</span> : <span className="muted">not yet</span>}</td>
                  <td data-l="Status">
                    <span className="chip neutral">{j.status}</span>
                  </td>
                  <td data-l="Checked">{fmtDate(j.created_at)}</td>
                  <td data-l="Follow up">
                    {j.follow_up_at ? (
                      <span style={j.follow_up_at <= t ? { color: "var(--warn-ink)", fontWeight: 600 } : undefined}>{fmtDay(j.follow_up_at)}</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function CvUsed({ job, cvs }: { job: Job; cvs: CvLite[] }) {
  const gone = cvs.length > 0 && !cvs.some((c) => c.id === job.cv_id);
  const tip = job.check_result && cvs.length ? suggestCv(job.check_result.extract.requirements, cvs, gone ? null : job.cv_id) : null;
  return (
    <div className="small" style={{ marginTop: 4 }}>
      <div className="muted">
        {job.cv_name ? (
          <>
            with {job.cv_name}
            {gone && " (since deleted)"}
          </>
        ) : (
          <>with your CV at the time{gone && " (since deleted)"}</>
        )}
      </div>
      {tip && (
        <div title={`Quick keyword estimate: ${tip.cv.name} mentions ${tip.covered} of ${tip.total} requirements${tip.usedCovered !== null ? `, the CV used ${tip.usedCovered}` : ""}. Open the job and use Compare my CVs for a real check.`}>
          <span style={{ color: "var(--accent-ink)", fontWeight: 600 }}>{gone ? "Re-run with" : "Try"} {tip.cv.name}</span>{" "}
          <span className="muted">
            {tip.covered}/{tip.total}
          </span>
        </div>
      )}
    </div>
  );
}
