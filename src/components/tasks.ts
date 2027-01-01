"use client";
import { useEffect, useSyncExternalStore } from "react";
import type { TaskKind, TaskRow } from "@/lib/queue";
import { supabase } from "@/lib/supabase-client";
import { callJson } from "./api";

/**
 * Work the app is doing for you.
 *
 * Long work (fit checks, drafts, interview prep, re-checks, tailored CVs, model comparisons) goes
 * into a queue on the server (the `tasks` table), so it keeps running when you change page, reload,
 * close the tab or switch device. This store reads that queue, faster while something is waiting.
 * Short work (reading a file, tidying a CV) is still tracked in this tab only.
 */
export type Task = {
  id: string;
  label: string;
  /** What it's about, e.g. the job title. */
  detail?: string;
  jobId?: string;
  kind?: string;
  status: "queued" | "running" | "done" | "error" | "cancelled";
  started: number;
  ended?: number;
  error?: string;
  seen?: boolean;
  /** True for work in the server queue. */
  server?: boolean;
  result?: Record<string, unknown> | null;
  created: number;
};

let local: Task[] = [];
let server: Task[] = [];
let merged: Task[] = [];
const seen = new Set<string>();
const listeners = new Set<() => void>();
const doneListeners = new Set<(t: Task) => void>();

function publish() {
  merged = [...server, ...local]
    .map((t) => (seen.has(t.id) ? { ...t, seen: true } : t))
    .sort((a, b) => b.created - a.created)
    .slice(0, 40);
  listeners.forEach((l) => l());
}

const ms = (s: string | null) => (s ? new Date(s).getTime() : undefined);
export function fromRow(r: TaskRow): Task {
  const status = r.status === "failed" ? "error" : r.status;
  return {
    id: r.id,
    label: r.label,
    detail: r.detail ?? undefined,
    jobId: r.job_id ?? (typeof r.payload?.jobId === "string" ? (r.payload.jobId as string) : undefined),
    kind: r.kind,
    status,
    created: ms(r.created_at)!,
    started: ms(r.started_at) ?? ms(r.created_at)!,
    ended: ms(r.finished_at),
    error: r.error ?? undefined,
    server: true,
    result: r.result,
  };
}

// ---------------------------------------------------------------- the server queue

let timer: ReturnType<typeof setTimeout> | null = null;
let lastPing = 0;
let polling = false;
let available = true;

async function poll() {
  if (!available) return;
  const since = new Date(Date.now() - 3 * 86400_000).toISOString();
  const { data, error } = await supabase().from("tasks").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(60);
  if (error) {
    // Before migration 007 there is no queue: the app falls back to running work directly.
    if (/does not exist|schema cache/i.test(error.message)) available = false;
    return;
  }
  const next = ((data ?? []) as TaskRow[]).map(fromRow);
  const before = new Map(server.map((t) => [t.id, t.status]));
  server = next;
  publish();
  for (const t of next) {
    const was = before.get(t.id);
    if (was && (was === "queued" || was === "running") && (t.status === "done" || t.status === "error")) doneListeners.forEach((l) => l(t));
  }
  // Work waiting but nothing running (a hand-over that didn't arrive): nudge the server.
  const waiting = next.filter((t) => t.status === "queued");
  if (waiting.length && !next.some((t) => t.status === "running") && Date.now() - Math.min(...waiting.map((t) => t.created)) > 15_000 && Date.now() - lastPing > 30_000) {
    lastPing = Date.now();
    callJson("/api/tasks/drain", {}).catch(() => {});
  }
}

function schedule() {
  if (timer) clearTimeout(timer);
  const busy = server.some((t) => t.status === "queued" || t.status === "running");
  timer = setTimeout(
    async () => {
      await poll().catch(() => {});
      schedule();
    },
    document.visibilityState === "hidden" ? 30_000 : busy ? 2500 : 20_000,
  );
}

/** Starts reading the queue (once per tab). */
export function startTaskPolling() {
  if (polling || typeof window === "undefined") return;
  polling = true;
  poll().finally(schedule);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") poll().finally(schedule);
  });
}

export type NewTask = { kind: TaskKind; label: string; detail?: string; payload: Record<string, unknown>; jobId?: string };

/** Adds work to your queue. Returns at once; Tasks shows progress. */
export async function enqueue(tasks: NewTask[]): Promise<Task[]> {
  if (!available) throw new Error("The task queue isn't set up yet (migration 007).");
  const { tasks: rows } = await callJson<{ tasks: TaskRow[] }>("/api/tasks", { tasks });
  const added = rows.map(fromRow);
  server = [...added, ...server.filter((t) => !added.some((a) => a.id === t.id))];
  publish();
  schedule();
  return added;
}

export const queueAvailable = () => available;

/** Takes waiting tasks out of the queue. Running ones finish. */
export async function cancelTasks(ids: string[]) {
  if (!ids.length) return;
  await supabase().from("tasks").update({ status: "cancelled", finished_at: new Date().toISOString() }).in("id", ids).eq("status", "queued");
  await poll();
}

export async function retryTask(id: string) {
  await supabase().from("tasks").update({ status: "queued", error: null, attempts: 0, started_at: null, finished_at: null }).eq("id", id).in("status", ["failed", "cancelled"]);
  lastPing = Date.now();
  await callJson("/api/tasks/drain", {}).catch(() => {});
  await poll();
  schedule();
}

/** Called when a queued task finishes (done or failed), e.g. to reload the jobs. */
export function onTaskDone(fn: (t: Task) => void): () => void {
  doneListeners.add(fn);
  return () => doneListeners.delete(fn);
}

export function useOnTaskDone(fn: (t: Task) => void) {
  useEffect(() => onTaskDone(fn), [fn]);
}

// ---------------------------------------------------------------- short work in this tab

export function track<T>(label: string, work: Promise<T>, opts: { detail?: string; jobId?: string; kind?: string; jobOf?: (r: T) => string | undefined } = {}): Promise<T> {
  const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const task: Task = { id, label, detail: opts.detail, jobId: opts.jobId, kind: opts.kind, status: "running", started: Date.now(), created: Date.now() };
  local = [task, ...local].slice(0, 20);
  publish();
  return work.then(
    (r) => {
      const jobId = opts.jobOf?.(r) ?? opts.jobId;
      local = local.map((t): Task => (t.id === id ? { ...t, status: "done", ended: Date.now(), jobId } : t));
      publish();
      return r;
    },
    (e: unknown) => {
      local = local.map((t): Task => (t.id === id ? { ...t, status: "error", ended: Date.now(), error: (e as Error)?.message ?? String(e) } : t));
      publish();
      throw e;
    },
  );
}

const active = (t: Task) => t.status === "running" || t.status === "queued";

export function markSeen() {
  for (const t of merged) if (!active(t)) seen.add(t.id);
  publish();
}

/** Removes a finished task from the list (and from the queue's history). */
export async function dismiss(id: string) {
  local = local.filter((t) => t.id !== id);
  const s = server.find((t) => t.id === id);
  server = server.filter((t) => t.id !== id);
  publish();
  if (s) await supabase().from("tasks").delete().eq("id", id).in("status", ["done", "failed", "cancelled"]);
}

export async function clearFinished() {
  const ids = server.filter((t) => !active(t)).map((t) => t.id);
  local = local.filter(active);
  server = server.filter(active);
  publish();
  if (ids.length) await supabase().from("tasks").delete().in("id", ids).in("status", ["done", "failed", "cancelled"]);
}

export function useTasks(): Task[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => merged,
    () => merged,
  );
}

/** A task of this kind still waiting or running for this job (so its button stays busy, even after a reload). */
export function useRunning(jobId: string | undefined, kind?: string): Task | undefined {
  return useTasks().find((t) => active(t) && t.jobId === jobId && (!kind || t.kind === kind));
}

/** The newest finished task of this kind for this job, e.g. to show a tailored CV's result. */
export function useLastDone(jobId: string | undefined, kind: string): Task | undefined {
  return useTasks().find((t) => t.status === "done" && t.jobId === jobId && t.kind === kind);
}
