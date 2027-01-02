"use client";
/**
 * Shared building blocks, so every screen looks and behaves the same:
 * one page header, one section card, one stat tile, one badge for the next step,
 * one fit bar and one empty state. Prefer these over one-off markup.
 */
import type { ReactNode } from "react";
import type { DecisionKind } from "@/lib/coverage";
import type { Job, JobStatus } from "@/lib/types";

/** Title, one line of context and the page's actions, in that order. */
export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <div className="page-head-text">
        <h1>{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

/** A card with a header row: title (and optional hint) on the left, actions on the right. */
export function Section({
  title,
  sub,
  actions,
  tone,
  id,
  children,
}: {
  title?: ReactNode;
  sub?: ReactNode;
  actions?: ReactNode;
  tone?: "warn" | "info";
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card section${tone ? ` tone-${tone}` : ""}`} id={id}>
      {(title || actions) && (
        <div className="section-head">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <div className="muted small">{sub}</div>}
          </div>
          {actions && <div className="section-actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, onClick, warn }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void; warn?: boolean }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="kpi">{value}</span>
      {sub && <span className="muted small">{sub}</span>}
    </>
  );
  return onClick ? (
    <button className={`card stat${warn ? " warn" : ""}`} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={`card stat${warn ? " warn" : ""}`}>{body}</div>
  );
}

export function Empty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="card empty">
      <span className="muted">{children}</span>
      {action}
    </div>
  );
}

export const NEXT_LABEL: Record<DecisionKind, string> = { send: "Send", adjust: "Adjust", tailor: "Tailor", no_tailor: "Don't tailor" };

/** The one signal to act on: what to do with this job. Falls back to the verdict on older reports. */
export function NextBadge({ job }: { job: Job }) {
  const d = job.check_result?.coverage?.decision;
  if (d) return <span className={`next n-${d.kind}`}>{NEXT_LABEL[d.kind]}</span>;
  const v = job.my_verdict ?? job.agent_verdict;
  return v ? <span className={`chip ${v}`}>{v}</span> : <span className="muted small">Not checked</span>;
}

export function StatusBadge({ status }: { status: JobStatus }) {
  return <span className={`status s-${status}`}>{STATUS_LABEL[status]}</span>;
}

export const STATUS_LABEL: Record<JobStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
  skipped: "Skipped",
};

/** Matched, partly and missing, as one thin bar. */
export function FitBar({ counts }: { counts: { matched: number; partial: number; missing: number } }) {
  const total = counts.matched + counts.partial + counts.missing;
  if (!total) return null;
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <span className="fit" title={`${counts.matched} matched, ${counts.partial} partly, ${counts.missing} missing`}>
      <span className="fitbar" aria-hidden>
        <span style={{ width: pct(counts.matched) }} className="m" />
        <span style={{ width: pct(counts.partial) }} className="p" />
        <span style={{ width: pct(counts.missing) }} className="x" />
      </span>
      <span className="fit-n">
        {counts.matched}/{total}
        <span className="sr-only"> requirements matched</span>
      </span>
    </span>
  );
}

/** A link to a job that opens in-app on click but still works with middle-click and "open in new tab". */
export function JobLink({ job, onOpen, className, children }: { job: Job; onOpen: (id: string) => void; className?: string; children: ReactNode }) {
  return (
    <a
      className={className}
      href={`?job=${encodeURIComponent(job.id)}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(job.id);
      }}
    >
      {children}
    </a>
  );
}

/** One job in a short list (Home): title, company and a line of context, with the next-step badge. */
export function JobList({ jobs, onOpen, meta, badge, metaFirst }: { jobs: Job[]; onOpen: (id: string) => void; meta: (j: Job) => string; badge?: (j: Job) => ReactNode; metaFirst?: boolean }) {
  return (
    <ul className="joblist">
      {jobs.map((j) => (
        <li key={j.id}>
          <JobLink job={j} onOpen={onOpen} className="joblist-item">
            <span className="joblist-main">
              <span className="job-title">{j.title || "Untitled role"}</span>
              <span className="muted small clamp1">{(metaFirst ? [meta(j), j.company] : [j.company, meta(j)]).filter(Boolean).join(" · ")}</span>
            </span>
            {badge ? badge(j) : <NextBadge job={j} />}
          </JobLink>
        </li>
      ))}
    </ul>
  );
}
