import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A simple task queue for long work, kept in the `tasks` table (migration 007).
 *
 * Adding a task returns at once; the server then works through your queue after the response
 * (Next's `after`), one task at a time so the model's rate limit isn't hit. A run stops starting
 * new tasks after TIME_BUDGET and hands over to a fresh request, so a long queue keeps going.
 * A task that was running when its server stopped (a new deploy, a crash) is retried once.
 *
 * Each task runs through the same endpoint code as a direct call, so a queued fit check is exactly
 * a fit check.
 */

export const TASK_KINDS = ["check", "draft", "interview", "reassess", "tailor", "compare-models", "search", "adjust", "discover"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export type TaskStatus = "queued" | "running" | "done" | "failed" | "cancelled";
export type TaskRow = {
  id: string;
  kind: TaskKind;
  label: string;
  detail: string | null;
  payload: Record<string, unknown>;
  model: string | null;
  status: TaskStatus;
  job_id: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  attempts: number;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
};

/** How many tasks of one person run at the same time. */
export const MAX_RUNNING = 1;
/** After this long, a run hands over to a new request instead of starting another task. */
export const TIME_BUDGET_MS = 150_000;
/** A task still "running" after this long lost its server, and is retried (once). */
export const STALE_MS = 6 * 60_000;
export const MAX_ATTEMPTS = 2;

export type Handler = (req: Request) => Promise<Response>;

/** What to keep from an endpoint's answer: enough to show and link the result, not the whole job. */
export function keepResult(kind: TaskKind, body: Record<string, unknown>): { result: Record<string, unknown>; jobId: string | null } {
  const job = body.job as { id?: string; title?: string | null; agent_verdict?: string | null } | undefined;
  if (kind === "tailor") return { result: { cv: body.cv, result: body.result }, jobId: null };
  if (kind === "compare-models") return { result: body, jobId: null };
  if (kind === "search") return { result: { summary: body.summary }, jobId: null };
  if (kind === "discover") return { result: { summary: body.summary }, jobId: null };
  if (kind === "adjust") return { result: { cv: body.cv, edits: body.edits }, jobId: null };
  return { result: { job_id: job?.id ?? null, title: job?.title ?? null, verdict: job?.agent_verdict ?? null }, jobId: job?.id ?? null };
}

/** Tasks that lost their server: back in the queue if they may try again, else failed. */
export async function recoverStale(db: SupabaseClient, now = Date.now()): Promise<void> {
  const cutoff = new Date(now - STALE_MS).toISOString();
  const { data } = await db.from("tasks").select("id, attempts").eq("status", "running").lt("started_at", cutoff);
  for (const t of (data ?? []) as { id: string; attempts: number }[]) {
    if (t.attempts < MAX_ATTEMPTS) await db.from("tasks").update({ status: "queued", started_at: null }).eq("id", t.id).eq("status", "running");
    else
      await db
        .from("tasks")
        .update({ status: "failed", error: "Stopped twice before finishing (the server restarted). Try again.", finished_at: new Date(now).toISOString() })
        .eq("id", t.id)
        .eq("status", "running");
  }
}

/** Takes the oldest queued task for this person, if nothing else is running. Only one caller can win a task. */
export async function claimNext(db: SupabaseClient): Promise<TaskRow | null> {
  const running = await db.from("tasks").select("id", { count: "exact", head: true }).eq("status", "running");
  if ((running.count ?? 0) >= MAX_RUNNING) return null;
  for (let i = 0; i < 3; i++) {
    const { data: next } = await db.from("tasks").select("id, attempts").eq("status", "queued").order("created_at").limit(1).maybeSingle();
    if (!next) return null;
    const { data: won } = await db
      .from("tasks")
      .update({ status: "running", started_at: new Date().toISOString(), attempts: (next as { attempts: number }).attempts + 1, error: null })
      .eq("id", (next as { id: string }).id)
      .eq("status", "queued")
      .select()
      .maybeSingle();
    if (won) return won as TaskRow;
  }
  return null;
}

export type DrainCtx = {
  db: SupabaseClient;
  token: string;
  origin: string;
  handlers: Record<TaskKind, Handler>;
  /** Starts a new request that carries on with the queue. */
  handOver: () => Promise<void>;
  now?: () => number;
};

/** Runs one task through its endpoint, as the person who queued it, and records the outcome. */
export async function runOne(ctx: DrainCtx, task: TaskRow): Promise<void> {
  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${ctx.token}` };
  if (task.model) headers["x-belegfit-model"] = task.model;
  // Tells an endpoint it runs inside the queue, so it doesn't start another drain.
  headers["x-belegfit-queue"] = "1";
  let status: TaskStatus = "done";
  let update: Record<string, unknown> = {};
  try {
    const res = await ctx.handlers[task.kind](new Request(`${ctx.origin}/api/${task.kind}`, { method: "POST", headers, body: JSON.stringify(task.payload) }));
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new Error(typeof body.error === "string" ? body.error : `Failed (${res.status}).`);
    const kept = keepResult(task.kind, body);
    update = { result: kept.result, ...(kept.jobId ? { job_id: kept.jobId } : {}) };
  } catch (e) {
    status = "failed";
    update = { error: (e as Error).message || "Something went wrong." };
  }
  // A task you cancelled while it ran stays cancelled.
  await ctx.db
    .from("tasks")
    .update({ status, ...update, finished_at: new Date().toISOString() })
    .eq("id", task.id)
    .eq("status", "running");
}

/** Works through the queue until it's empty or the time budget is used, then hands over if work is left. */
export async function drain(ctx: DrainCtx): Promise<number> {
  const now = ctx.now ?? Date.now;
  const t0 = now();
  await recoverStale(ctx.db, t0);
  let done = 0;
  while (now() - t0 < TIME_BUDGET_MS) {
    const task = await claimNext(ctx.db);
    if (!task) return done;
    await runOne(ctx, task);
    done++;
  }
  const { count } = await ctx.db.from("tasks").select("id", { count: "exact", head: true }).eq("status", "queued");
  if ((count ?? 0) > 0) await ctx.handOver();
  return done;
}
