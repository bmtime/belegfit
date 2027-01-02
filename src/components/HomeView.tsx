"use client";
import { useEffect, useState } from "react";
import { isMissingSchema } from "@/lib/runs";
import { supabase } from "@/lib/supabase-client";
import { dueLabel, followUpBuckets } from "@/lib/followups";
import { JobList, PageHeader, Section, Stat, STATUS_LABEL, StatusBadge } from "./ui";
import type { Job } from "@/lib/types";
import { addDays, fmtDate, fmtDay, today } from "./api";

type Go = (view: "check" | "jobs" | "evals" | "cv" | "inbox") => void;

export function HomeView({ jobs, onOpen, go }: { jobs: Job[]; onOpen: (id: string) => void; go: Go }) {
  const [cvCount, setCvCount] = useState<number | null>(null);
  const [inboxNew, setInboxNew] = useState<number | null>(null);
  useEffect(() => {
    supabase()
      .from("found_jobs")
      .select("id", { count: "exact", head: true })
      .eq("status", "new")
      .then((r) => setInboxNew(r.error ? null : (r.count ?? 0)));
  }, []);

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
  const RANKS: Record<string, number> = { send: 0, adjust: 1, tailor: 2 };
  const toDecide = jobs
    .filter((j) => j.status === "saved" && (j.check_result?.coverage ? j.check_result.coverage.decision.kind !== "no_tailor" : j.agent_verdict && j.agent_verdict !== "skip"))
    .sort((a, b) => (RANKS[a.check_result?.coverage?.decision.kind ?? ""] ?? 3) - (RANKS[b.check_result?.coverage?.decision.kind ?? ""] ?? 3))
    .slice(0, 5);
  const noVerdict = jobs.filter((j) => j.agent_verdict && !j.my_verdict).length;

  const steps = [
    { done: (cvCount ?? 0) > 0, title: "Add your CV", text: "Upload a PDF or Word file. Add one per kind of role if you like, plus your LinkedIn profile.", action: () => go("cv"), label: "Add CV" },
    { done: jobs.length > 0, title: "Check your first job", text: "Paste an ad or its link, and get apply, stretch or skip, with your CV's evidence for each requirement.", action: () => go("check"), label: "Check a job" },
    { done: false, optional: true, title: "Make adding ads quicker", text: "Drag the + Belegfit bookmark to your browser bar, or add Belegfit to your phone's Home Screen.", action: () => go("check"), label: "Show me how" },
  ];
  // Set up = a CV and one checked job. Your own verdicts are a habit, not a setup step: see the tip below.
  const setupDone = steps.slice(0, 2).every((s) => s.done);
  const next = steps.find((s) => !s.done);

  if (cvCount === null) return <div className="muted">Loading…</div>;

  return (
    <>
      <PageHeader
        title={setupDone ? "Your job search" : "Welcome to Belegfit"}
        sub={
          setupDone
            ? `${thisWeek} job${thisWeek === 1 ? "" : "s"} checked in the last 7 days.`
            : "Belegfit tells you honestly whether a job is worth applying for, with a line from your CV behind every match."
        }
        actions={
          <button className="btn primary" onClick={() => go("check")}>
            + Check a job
          </button>
        }
      />

      {!setupDone && (
        <Section title="Get started" actions={<span className="muted small">{steps.slice(0, 2).filter((s) => s.done).length} of 2 done</span>}>
          <ol className="steps">
            {steps.map((s, i) => {
              const isNext = s === next;
              return (
                <li key={s.title} className={`step${isNext ? " is-next" : ""}${s.done ? " is-done" : ""}`}>
                  <span className="step-n" aria-hidden="true">
                    {s.done ? "✓" : i + 1}
                  </span>
                  <div className="step-text">
                    <b>
                      {s.title}
                      {s.optional && <span className="muted" style={{ fontWeight: 400 }}> · optional</span>}
                    </b>
                    {!s.done && <span className="small">{s.text}</span>}
                  </div>
                  {!s.done && (
                    <button className={`btn step-btn${isNext ? " primary" : ""}`} onClick={s.action}>
                      {s.label}
                    </button>
                  )}
                </li>
              );
            })}
          </ol>
        </Section>
      )}

      {jobs.length > 0 && (
        <div className="kpis home-kpis">
          <Stat label="Jobs checked" value={jobs.length} sub={`${thisWeek} this week`} onClick={() => go("jobs")} />
          <Stat label="Applied" value={count("applied") + count("interview") + count("offer") + count("rejected")} sub={`${count("interview")} interviewing · ${count("offer")} offer${count("offer") === 1 ? "" : "s"}`} onClick={() => go("jobs")} />
          {inboxNew !== null && <Stat label="Job inbox" value={inboxNew} sub={inboxNew ? "new ads to look at" : "nothing new"} onClick={() => go("inbox")} />}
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
        <div className="grid-2">
          {(followUps.length > 0 || followSoon.length > 0) && (
            <Section title="Follow-ups" sub="Applications to chase today and in the next 7 days." tone={followUps.length ? "warn" : undefined}>
              <JobList
                jobs={[...followUps, ...followSoon]}
                onOpen={onOpen}
                badge={(j) => <StatusBadge status={j.status} />}
                metaFirst
                meta={(j) => `${dueLabel(j.follow_up_at!, t)}${j.applied_at ? ` · applied ${fmtDay(j.applied_at)}` : ""}`}
              />
            </Section>
          )}
          {toDecide.length > 0 && (
            <Section title="Worth deciding on" sub="Ready to send or close, not applied yet.">
              <JobList jobs={toDecide} onOpen={onOpen} meta={(j) => j.check_result?.coverage?.decision.cv_name || ""} />
            </Section>
          )}
        </div>
      )}

      {jobs.length > 0 && (
        <Section
          title="Recent jobs"
          actions={
            <button className="btn sm" onClick={() => go("jobs")}>
              All jobs
            </button>
          }
        >
          <JobList jobs={jobs.slice(0, 5)} onOpen={onOpen} meta={(j) => `${fmtDate(j.created_at)} · ${STATUS_LABEL[j.status]}`} />
        </Section>
      )}

      {setupDone && judged.length < 20 && (
        <p className="muted small" style={{ margin: 0 }}>
          Tip: save your own verdict on every job. At about 20, Evals can tell you how far to trust the agent ({judged.length} so far).
        </p>
      )}
    </>
  );
}
