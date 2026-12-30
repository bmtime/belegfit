"use client";
import type { Job } from "@/lib/types";
import { fmtDate } from "./api";

export function JobsView({ jobs, onOpen }: { jobs: Job[]; onOpen: (id: string) => void }) {
  return (
    <>
      <div>
        <h1>Your jobs</h1>
        <p className="muted" style={{ margin: "6px 0 0" }}>
          {jobs.length} checked · {jobs.filter((j) => j.status === "applied" || j.status === "interview").length} applied or interviewing
        </p>
      </div>
      {jobs.length === 0 ? (
        <div className="card muted">No jobs yet. Check one on the Check tab.</div>
      ) : (
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th scope="col" style={{ width: "14%" }}>Checked</th>
                <th scope="col" style={{ width: "40%" }}>Role</th>
                <th scope="col" style={{ width: "14%" }}>Agent</th>
                <th scope="col" style={{ width: "14%" }}>You</th>
                <th scope="col" style={{ width: "18%" }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id} className="click" onClick={() => onOpen(j.id)}>
                  <td>{fmtDate(j.created_at)}</td>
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
                  </th>
                  <td>{j.agent_verdict ? <span className={`chip ${j.agent_verdict}`}>{j.agent_verdict}</span> : "—"}</td>
                  <td>{j.my_verdict ? <span className={`chip ${j.my_verdict}`}>{j.my_verdict}</span> : <span className="muted">not yet</span>}</td>
                  <td>
                    <span className="chip neutral">{j.status}</span>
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
