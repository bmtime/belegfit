"use client";
import { useEffect, useState } from "react";
import { isMissingSchema } from "@/lib/runs";
import { supabase } from "@/lib/supabase-client";
import { dueLabel, followUpBuckets } from "@/lib/followups";
import type { Job } from "@/lib/types";
import { addDays, fmtDate, fmtDay, today } from "./api";

type Go = (view: "check" | "jobs" | "evals" | "cv") => void;

export function HomeView({ jobs, onOpen, go }: { jobs: Job[]; onOpen: (id: string) => void; go: Go }) {
  const [cvCount, setCvCount] = useState<number | null>(null);

  useEffect(() => {
    (async () => {
      const sb = supabase();
      const r = await sb.from("cvs").select("id", { count: "exact", head: true }).neq("text", "");
      if (!r.error) return setCvCount(r.count ?? 0);
      if (isMissingSchema(r.error.message)) {
        const old = await sb.from("cv").select("text").maybeSingle();
        return setCvCount(old.data?.text?.trim() ? 1 : 0);
      }
      setCvCount(0);
    })();
  }, []);

  const t = today();
  const weekAgo = addDays(t, -7);
  const judged = jobs.filter((j) => j.my_verdict && j.agent_verdict);
  const agree = judged.filter((j) => j.my_verdict === j.agent_verdict).length;
  const count = (s: Job["status"]) => jobs.filter((j) => j.status === s).length;
  const thisWeek = jobs.filter((j) => j.created_at.slice(0, 10) >= weekAgo).length;
  const { due: followUps, soon: followSoon } = followUpBuckets(jobs, t);
  const toDecide = jobs.filter((j) => j.status === "saved" && j.agent_verdict && j.agent_verdict !== "skip").slice(0, 5);
  const noVerdict = jobs.filter((j) => j.agent_verdict && !j.my_verdict).length;

  const steps = [
    { done: (cvCount ?? 0) > 0, title: "Add your CV", text: "Upload a PDF or Word file. Add one per kind of role if you like, plus your LinkedIn profile.", action: () => go("cv"), label: "Add CV" },
    { done: jobs.length > 0, title: "Check your first job", text: "Paste an ad or its link, and get apply, stretch or skip, with your CV's evidence for each requirement.", action: () => go("check"), label: "Check a job" },
    { done: judged.length > 0, title: "Save your own verdict", text: "On a job's report, say what you think. After about 20, Evals shows how far to trust the agent.", action: () => (jobs[0] ? onOpen(jobs[0].id) : go("check")), label: jobs[0] ? "Open latest job" : "Check a job" },
    { done: false, optional: true, title: "Make adding ads quicker", text: "Drag the + Belegfit bookmark to your browser bar, or add Belegfit to your phone's Home Screen.", action: () => go("check"), label: "Show me how" },
  ];
  const setupDone = steps.slice(0, 3).every((s) => s.done);
  const next = steps.find((s) => !s.done);

  if (cvCount === null) return <div className="muted">Loading…</div>;

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div>
          <h1>{setupDone ? "Your job search" : "Welcome to Belegfit"}</h1>
          <p className="muted" style={{ margin: "6px 0 0", maxWidth: 680 }}>
            {setupDone
              ? `${thisWeek} job${thisWeek === 1 ? "" : "s"} checked in the last 7 days.`
              : "Belegfit tells you honestly whether a job is worth applying for, with a line from your CV behind every match. Three steps to get going."}
          </p>
        </div>
        <button className="btn primary" onClick={() => go("check")}>
          + Check a job
        </button>
      </div>

      {!setupDone && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2>Get started</h2>
            <span className="muted small">
              {steps.slice(0, 3).filter((s) => s.done).length} of 3 done
            </span>
          </div>
          <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
            {steps.map((s, i) => {
              const isNext = s === next;
              return (
                <li
                  key={s.title}
                  className="step"
                  style={{
                    display: "flex", gap: 14, alignItems: "flex-start", padding: 14, borderRadius: 10,
                    border: `1px solid ${isNext ? "var(--accent-line)" : "var(--line2)"}`, background: isNext ? "var(--accent-bg)" : "transparent",
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      flex: "none", width: 28, height: 28, borderRadius: 999, display: "grid", placeItems: "center", fontWeight: 700, fontSize: 14,
                      background: s.done ? "var(--accent)" : "var(--card)", color: s.done ? "#fff" : "var(--ink2)", border: s.done ? "none" : "1px solid var(--line)",
                    }}
                  >
                    {s.done ? "✓" : i + 1}
                  </span>
                  <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 2 }}>
                    <b style={s.done ? { textDecoration: "line-through", color: "var(--muted)" } : undefined}>
                      {s.title}
                      {s.optional && <span className="muted" style={{ fontWeight: 400 }}> · optional</span>}
                    </b>
                    {!s.done && <span className="small" style={{ color: "var(--ink2)" }}>{s.text}</span>}
                  </div>
                  {!s.done && (
                    <button className={`btn step-btn${isNext ? " primary" : ""}`} style={{ flex: "none" }} onClick={s.action}>
                      {s.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {jobs.length > 0 && (
        <div className="kpis home-kpis">
          <Stat label="Jobs checked" value={jobs.length} sub={`${thisWeek} this week`} onClick={() => go("jobs")} />
          <Stat label="Applied" value={count("applied") + count("interview") + count("offer") + count("rejected")} sub={`${count("interview")} interviewing · ${count("offer")} offer${count("offer") === 1 ? "" : "s"}`} onClick={() => go("jobs")} />
          <Stat label="Follow-ups due" value={followUps.length} sub={followUps.length ? "see below" : followSoon.length ? `${followSoon.length} later this week` : "nothing due"} onClick={() => go("jobs")} warn={followUps.length > 0} />
          <Stat
            label="Agent agrees with you"
            value={judged.length ? `${Math.round((agree / judged.length) * 100)}%` : "—"}
            sub={judged.length ? `${agree} of ${judged.length} judged` : `${noVerdict} job${noVerdict === 1 ? "" : "s"} waiting for your verdict`}
            onClick={() => go("evals")}
          />
        </div>
      )}

      {(followUps.length > 0 || followSoon.length > 0 || toDecide.length > 0) && (
        <div className="row">
          {followUps.length > 0 && (
            <div className="panel-warn" style={{ flex: "1 1 320px" }}>
              <b>Follow up today</b>
              <JobList jobs={followUps} onOpen={onOpen} meta={(j) => `${dueLabel(j.follow_up_at!, t)}${j.applied_at ? ` · applied ${fmtDay(j.applied_at)}` : ""}`} />
            </div>
          )}
          {followSoon.length > 0 && (
            <div className="card" style={{ flex: "1 1 320px" }}>
              <b>Follow-ups this week</b>
              <div className="muted small">Applications to chase in the next 7 days.</div>
              <JobList jobs={followSoon} onOpen={onOpen} meta={(j) => `${dueLabel(j.follow_up_at!, t)} · ${fmtDay(j.follow_up_at!)}${j.applied_at ? ` · applied ${fmtDay(j.applied_at)}` : ""}`} />
            </div>
          )}
          {toDecide.length > 0 && (
            <div className="card" style={{ flex: "1 1 320px" }}>
              <b>Worth deciding on</b>
              <div className="muted small">Checked, rated apply or stretch, not applied yet.</div>
              <JobList jobs={toDecide} onOpen={onOpen} meta={(j) => `agent: ${j.agent_verdict}${j.my_verdict ? ` · you: ${j.my_verdict}` : ""}`} />
            </div>
          )}
        </div>
      )}

      {jobs.length > 0 && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <h2>Recent jobs</h2>
            <button className="btn" onClick={() => go("jobs")}>
              All jobs
            </button>
          </div>
          <JobList jobs={jobs.slice(0, 5)} onOpen={onOpen} meta={(j) => `${fmtDate(j.created_at)} · ${j.status}`} chip />
        </div>
      )}

      {setupDone && judged.length < 20 && (
        <p className="muted small" style={{ margin: 0 }}>
          Tip: save your own verdict on every job. At about 20, the Evals tab can tell you how far to trust the agent ({judged.length} so far).
        </p>
      )}
    </>
  );
}

function Stat({ label, value, sub, onClick, warn }: { label: string; value: string | number; sub: string; onClick: () => void; warn?: boolean }) {
  return (
    <button className="card" onClick={onClick} style={{ gap: 4, textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", ...(warn ? { borderColor: "var(--warn-line)", background: "var(--warn-panel)" } : {}) }}>
      <span className="muted small">{label}</span>
      <span className="kpi">{value}</span>
      <span className="muted small">{sub}</span>
    </button>
  );
}

function JobList({ jobs, onOpen, meta, chip }: { jobs: Job[]; onOpen: (id: string) => void; meta: (j: Job) => string; chip?: boolean }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
      {jobs.map((j) => (
        <li key={j.id} style={{ borderTop: "1px solid var(--line2)" }}>
          <button
            onClick={() => onOpen(j.id)}
            style={{ all: "unset", cursor: "pointer", display: "flex", gap: 10, alignItems: "center", width: "100%", boxSizing: "border-box", padding: "10px 0", minHeight: 44 }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ fontWeight: 600 }}>{j.title || "Untitled role"}</span>
              {j.company ? <span className="muted">, {j.company}</span> : null}
              <span className="muted small" style={{ display: "block" }}>{meta(j)}</span>
            </span>
            {chip && j.agent_verdict && <span className={`chip ${j.agent_verdict}`}>{j.agent_verdict}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
