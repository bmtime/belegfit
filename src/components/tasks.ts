"use client";
import { useSyncExternalStore } from "react";

/**
 * Work the app has started and is waiting for (checks, drafts, comparisons...).
 * Kept outside the pages, so a task keeps going, and reports back, when you move to another page.
 * Lives in this browser tab: a reload forgets the list, though the server still finishes and saves.
 */
export type Task = {
  id: string;
  label: string;
  /** What it's about, e.g. the job title. */
  detail?: string;
  jobId?: string;
  kind?: string;
  status: "running" | "done" | "error";
  started: number;
  ended?: number;
  error?: string;
  seen?: boolean;
};

let tasks: Task[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (next: Task[]) => {
  tasks = next;
  emit();
};

export function track<T>(label: string, work: Promise<T>, opts: { detail?: string; jobId?: string; kind?: string; jobOf?: (r: T) => string | undefined } = {}): Promise<T> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const task: Task = { id, label, detail: opts.detail, jobId: opts.jobId, kind: opts.kind, status: "running", started: Date.now() };
  set([task, ...tasks].slice(0, 30));
  return work.then(
    (r) => {
      const jobId = opts.jobOf?.(r) ?? opts.jobId;
      set(tasks.map((t): Task => (t.id === id ? { ...t, status: "done", ended: Date.now(), jobId } : t)));
      return r;
    },
    (e: unknown) => {
      set(tasks.map((t): Task => (t.id === id ? { ...t, status: "error", ended: Date.now(), error: (e as Error)?.message ?? String(e) } : t)));
      throw e;
    },
  );
}

export const markSeen = () => set(tasks.map((t) => (t.status === "running" ? t : { ...t, seen: true })));
export const dismiss = (id: string) => set(tasks.filter((t) => t.id !== id));
export const clearFinished = () => set(tasks.filter((t) => t.status === "running"));

export function useTasks(): Task[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => tasks,
    () => tasks,
  );
}

/** Whether a task of this kind is still running for this job (so buttons stay disabled after you come back). */
export function useRunning(jobId: string | undefined, kind?: string): Task | undefined {
  return useTasks().find((t) => t.status === "running" && t.jobId === jobId && (!kind || t.kind === kind));
}
