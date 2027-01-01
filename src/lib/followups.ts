import type { Job } from "./types";

/** Days between two YYYY-MM-DD dates (b − a), in whole days. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

type FollowJob = Pick<Job, "follow_up_at" | "status">;

/**
 * Splits open applications into follow-ups that are due (today or overdue)
 * and those coming up within `horizon` days. Only applied or interviewing jobs count.
 */
export function followUpBuckets<T extends FollowJob>(jobs: T[], today: string, horizon = 7): { due: T[]; soon: T[] } {
  const open = jobs
    .filter((j) => j.follow_up_at && (j.status === "applied" || j.status === "interview"))
    .sort((a, b) => a.follow_up_at!.localeCompare(b.follow_up_at!));
  const due = open.filter((j) => j.follow_up_at! <= today);
  const soon = open.filter((j) => {
    const d = daysBetween(today, j.follow_up_at!);
    return d > 0 && d <= horizon;
  });
  return { due, soon };
}

/** "overdue by 3 days", "due today", "in 2 days", "tomorrow". */
export function dueLabel(followUpAt: string, today: string): string {
  const d = daysBetween(today, followUpAt);
  if (d < 0) return `overdue by ${-d} day${d === -1 ? "" : "s"}`;
  if (d === 0) return "due today";
  if (d === 1) return "tomorrow";
  return `in ${d} days`;
}
