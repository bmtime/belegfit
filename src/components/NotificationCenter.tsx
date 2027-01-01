"use client";
import { useEffect, useRef, useState } from "react";
import { clearFinished, dismiss, markSeen, useTasks, type Task } from "./tasks";

const secs = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);

/** Header button with running and finished tasks, plus a short pop-up when one ends. */
export function NotificationCenter({ onOpenJob }: { onOpenJob: (id: string) => void }) {
  const tasks = useTasks();
  const [open, setOpen] = useState(false);
  const [, tick] = useState(0);
  const [toasts, setToasts] = useState<Task[]>([]);
  const prev = useRef<Map<string, Task["status"]>>(new Map());
  const box = useRef<HTMLDivElement>(null);

  const running = tasks.filter((t) => t.status === "running");
  const unseen = tasks.filter((t) => t.status !== "running" && !t.seen).length;

  // Update the running timers once a second.
  useEffect(() => {
    if (!running.length) return;
    const t = setInterval(() => tick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [running.length]);

  // A pop-up for each task that just finished.
  useEffect(() => {
    const ended = tasks.filter((t) => t.status !== "running" && prev.current.get(t.id) === "running");
    prev.current = new Map(tasks.map((t) => [t.id, t.status]));
    if (!ended.length) return;
    setToasts((ts) => [...ended, ...ts].slice(0, 3));
    const timer = setTimeout(() => setToasts((ts) => ts.filter((t) => !ended.some((e) => e.id === t.id))), 8000);
    return () => clearTimeout(timer);
  }, [tasks]);

  // Leave running tasks out of the count once the list has been seen.
  useEffect(() => {
    if (open) markSeen();
  }, [open, tasks.length]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  // Warn before closing the tab while something is still running.
  useEffect(() => {
    if (!running.length) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running.length]);

  const openJob = (t: Task) => {
    if (t.jobId) onOpenJob(t.jobId);
    setOpen(false);
  };

  return (
    <div className="nc" ref={box}>
      <button
        className={`tab nc-btn${running.length ? " busy" : ""}`}
        aria-expanded={open}
        aria-label={`Tasks: ${running.length} running${unseen ? `, ${unseen} finished` : ""}`}
        onClick={() => setOpen((o) => !o)}
      >
        {running.length ? <span className="spinner" aria-hidden /> : <span aria-hidden>✓</span>}
        Tasks
        {running.length > 0 && <b className="nc-count">{running.length}</b>}
        {!running.length && unseen > 0 && <b className="nc-count done">{unseen}</b>}
      </button>

      {open && (
        <div className="nc-panel" role="dialog" aria-label="Tasks">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <b>Tasks</b>
            {tasks.some((t) => t.status !== "running") && (
              <button className="linkish small" onClick={clearFinished}>
                Clear finished
              </button>
            )}
          </div>
          {!tasks.length && <div className="muted small">Nothing yet. Checks, drafts and comparisons show up here while they run, even if you change page.</div>}
          {tasks.map((t) => (
            <div key={t.id} className={`nc-item nc-${t.status}`}>
              <div className="nc-icon" aria-hidden>
                {t.status === "running" ? <span className="spinner" /> : t.status === "done" ? "✓" : "!"}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>
                  <b>{t.label}</b>
                  {t.detail && <span className="muted"> · {t.detail}</span>}
                </div>
                <div className="small muted">
                  {t.status === "running"
                    ? `Running for ${secs(Date.now() - t.started)}. You can keep working.`
                    : t.status === "done"
                      ? `Done in ${secs((t.ended ?? Date.now()) - t.started)}`
                      : `Failed after ${secs((t.ended ?? Date.now()) - t.started)}: ${t.error}`}
                </div>
                {t.status !== "running" && t.jobId && (
                  <button className="linkish small" onClick={() => openJob(t)}>
                    Open the job
                  </button>
                )}
              </div>
              {t.status !== "running" && (
                <button className="linkish small" aria-label="Remove" onClick={() => dismiss(t.id)}>
                  ×
                </button>
              )}
            </div>
          ))}
          <div className="muted small">The list is kept in this tab. If you reload, running work still finishes and is saved on the server.</div>
        </div>
      )}

      <div className="toasts" aria-live="polite">
        {!open && toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.status}`}>
            <b>{t.status === "done" ? "Done" : "Failed"}:</b> {t.label}
            {t.detail ? ` · ${t.detail}` : ""}
            {t.status === "error" && <div className="small">{t.error}</div>}
            {t.jobId && (
              <button className="linkish small" onClick={() => openJob(t)}>
                Open
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
