"use client";
import { useState } from "react";
import { findDuplicates, keeper, workOn } from "@/lib/duplicates";
import type { Job } from "@/lib/types";
import { deleteJob, fmtDate, updateJob } from "./api";
import { NextBadge, Section, StatusBadge } from "./ui";

/** Marks two jobs as different jobs, so they stop being flagged. */
async function markDistinct(jobs: Job[]) {
  for (const j of jobs) {
    const others = jobs.filter((x) => x.id !== j.id).map((x) => x.id);
    const fb = j.feedback ?? { rows: {} };
    await updateJob(j.id, { feedback: { ...fb, rows: fb.rows ?? {}, distinct_from: [...new Set([...(fb.distinct_from ?? []), ...others])] } });
  }
}

/**
 * Jobs that look like the same job saved twice. You decide: remove a copy (its report and notes go
 * with it), or say they're different jobs. Nothing is removed without your click.
 */
export function DuplicatesPanel({ jobs, onOpen, onChanged }: { jobs: Job[]; onOpen: (id: string) => void; onChanged?: () => void }) {
  const groups = findDuplicates(jobs);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!groups.length) return null;
  const extra = groups.reduce((n, g) => n + g.length - 1, 0);

  async function act(f: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await f();
      setAsking("");
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <div className="panel-warn small dup-bar">
        <span>
          <b>
            {extra} job{extra === 1 ? "" : "s"} look{extra === 1 ? "s" : ""} like {extra === 1 ? "a duplicate" : "duplicates"}
          </b>{" "}
          of one you already have.
        </span>
        <button className="btn sm" onClick={() => setOpen(true)}>
          Review
        </button>
      </div>
    );

  return (
    <Section
      title="Possible duplicates"
      sub="The same job saved twice, under another link or company name. Keep one: removing a copy deletes its report and notes."
      tone="warn"
      actions={
        <button className="btn sm" onClick={() => setOpen(false)}>
          Close
        </button>
      }
    >
      {error && <div className="error">{error}</div>}
      {groups.map((g) => {
        const keep = keeper(g);
        return (
          <div key={g[0].id} className="dup-group">
            {g.map((j) => {
              const work = workOn(j);
              return (
                <div key={j.id} className="dup-row">
                  <span className="dup-main">
                    <button className="linkish job-title" onClick={() => onOpen(j.id)}>
                      {j.title || "Untitled role"}
                    </button>
                    <span className="muted small">
                      {[j.company, `saved ${fmtDate(j.created_at)}`, work.length ? `has ${work.join(", ")}` : "nothing of yours on it yet"].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <NextBadge job={j} />
                  <StatusBadge status={j.status} />
                  {j.id === keep.id ? (
                    <span className="chip-now">suggested to keep</span>
                  ) : asking === j.id ? (
                    <span className="btns">
                      <button className="btn sm primary" disabled={busy} onClick={() => act(() => deleteJob(j.id))}>
                        {busy ? "Removing…" : "Remove this copy"}
                      </button>
                      <button className="btn sm" disabled={busy} onClick={() => setAsking("")}>
                        Cancel
                      </button>
                    </span>
                  ) : (
                    <button className="btn sm" disabled={busy} onClick={() => setAsking(j.id)}>
                      Remove
                    </button>
                  )}
                </div>
              );
            })}
            <button className="linkish small muted-link" disabled={busy} onClick={() => act(() => markDistinct(g))}>
              These are different jobs
            </button>
          </div>
        );
      })}
    </Section>
  );
}

/** On a job page: this looks like a job you already have. */
export function DuplicateNotice({ job, jobs, onOpen, onRemoved, onChanged }: { job: Job; jobs: Job[]; onOpen: (id: string) => void; onRemoved: () => void; onChanged: () => void }) {
  const group = findDuplicates(jobs).find((g) => g.some((x) => x.id === job.id));
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!group) return null;
  const others = group.filter((x) => x.id !== job.id);
  const keep = keeper(group);
  return (
    <div className="panel-warn small dup-bar">
      <span>
        <b>Looks like a job you already have:</b>{" "}
        {others.map((o, i) => (
          <span key={o.id}>
            {i > 0 && ", "}
            <button className="linkish" onClick={() => onOpen(o.id)}>
              {o.title || "Untitled role"}
            </button>{" "}
            (saved {fmtDate(o.created_at)})
          </span>
        ))}
        . {keep.id === job.id ? "This copy has more of your work, so it's the one to keep." : ""}
      </span>
      <span className="btns">
        {asking ? (
          <>
            <button
              className="btn sm primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await deleteJob(job.id);
                onRemoved();
              }}
            >
              {busy ? "Removing…" : "Remove this copy"}
            </button>
            <button className="btn sm" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="btn sm" onClick={() => setAsking(true)}>
              Remove this copy
            </button>
            <button
              className="linkish small muted-link"
              onClick={async () => {
                await markDistinct(group);
                onChanged();
              }}
            >
              Not the same job
            </button>
          </>
        )}
      </span>
    </div>
  );
}
