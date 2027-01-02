"use client";
import { useEffect, useState } from "react";
import { applyEdits, type AdjustEdit } from "@/lib/adjust";
import { supabase } from "@/lib/supabase-client";
import { callJson } from "./api";
import { enqueue, queueAvailable, useTasks } from "./tasks";

// Previews you saved or cancelled, so a finished task isn't shown again.
const HANDLED_KEY = "belegfit-adjust-handled";
function handled(): string[] {
  try {
    return JSON.parse(localStorage.getItem(HANDLED_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}
function markHandled(id: string | undefined) {
  if (!id) return;
  try {
    localStorage.setItem(HANDLED_KEY, JSON.stringify([id, ...handled()].slice(0, 50)));
  } catch {
    /* the preview may show again after a reload; nothing is saved either way */
  }
}

type Preview = { cv: { id: string; name: string; text: string }; edits: AdjustEdit[] };
type Saved = { id: string; name: string; copy: boolean; count: number };

/**
 * One-click Adjust. "Preview changes" asks the AI where each suggested line goes and how to word
 * it; you see every change, untick any you don't want, and only "Save" writes to your CVs.
 */
export function AdjustPreview({ jobId, cvName, editHref, disabled, onRecheck }: { jobId: string; cvName: string; editHref?: string; disabled: boolean; onRecheck: (cvId: string) => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<"" | "preview" | "save">("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<Saved | null>(null);

  // The preview runs in the server queue, so you can leave the page; it's here when you come back.
  const task = useTasks().find((t) => t.server && t.kind === "adjust" && t.jobId === jobId);
  const waiting = !!task && (task.status === "queued" || task.status === "running");
  useEffect(() => {
    if (!task || preview || saved || handled().includes(task.id)) return;
    if (task.status === "done" && task.result) show(task.result as unknown as Preview);
    if (task.status === "error") setError(task.error ?? "The preview failed.");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task?.id, task?.status]);

  function show(p: Preview) {
    setPreview(p);
    setKeep(Object.fromEntries(p.edits.map((e) => [e.id, true])));
    setTexts(Object.fromEntries(p.edits.map((e) => [e.id, e.text])));
  }

  async function load() {
    setError("");
    setSaved(null);
    markHandled(task?.id);
    if (queueAvailable()) {
      setBusy("preview");
      try {
        await enqueue([{ kind: "adjust", label: "Adjust preview", detail: cvName, payload: { jobId }, jobId }]);
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy("");
      }
      return;
    }
    setBusy("preview");
    try {
      show(await callJson<Preview>("/api/adjust", { jobId }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const kept = preview ? preview.edits.filter((e) => keep[e.id]).map((e) => ({ ...e, text: texts[e.id] ?? e.text })) : [];

  async function save(copy: boolean) {
    if (!preview || !kept.length) return;
    setBusy("save");
    setError("");
    try {
      const sb = supabase();
      // Saving onto a CV that changed since the preview would put lines in the wrong place.
      const { data: now, error: readErr } = await sb.from("cvs").select("text").eq("id", preview.cv.id).single();
      if (readErr) throw new Error(readErr.message);
      if ((now?.text ?? "") !== preview.cv.text) throw new Error(`${preview.cv.name} changed since this preview. Click Preview changes again.`);
      const text = applyEdits(preview.cv.text, kept);
      if (copy) {
        const { data: u } = await sb.auth.getUser();
        const name = `${preview.cv.name.replace(/\s*\(adjusted\)\s*$/i, "").slice(0, 40)} (adjusted)`;
        const { data, error } = await sb.from("cvs").insert({ user_id: u.user?.id, name, text, is_default: false }).select("id, name").single();
        if (error) throw new Error(error.message);
        setSaved({ id: data.id, name: data.name, copy: true, count: kept.length });
      } else {
        const { error } = await sb.from("cvs").update({ text, updated_at: new Date().toISOString() }).eq("id", preview.cv.id);
        if (error) throw new Error(error.message);
        setSaved({ id: preview.cv.id, name: preview.cv.name, copy: false, count: kept.length });
      }
      markHandled(task?.id);
      setPreview(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (saved)
    return (
      <div className="panel-info small adjust-done">
        <span>
          {saved.copy ? (
            <>
              Saved as a new CV, <b>{saved.name}</b>.
            </>
          ) : (
            <>
              <b>{saved.name}</b> updated with {saved.count} change{saved.count === 1 ? "" : "s"}.
            </>
          )}{" "}
          Re-check this job to see the new verdict.
        </span>
        <span className="btns">
          <button className="btn primary" disabled={disabled} onClick={() => onRecheck(saved.id)}>
            Re-check with {saved.copy ? "it" : saved.name}
          </button>
          <a className="btn" href={`?tab=cv&cv=${saved.id}`}>
            Open CV
          </a>
        </span>
      </div>
    );

  if (!preview)
    return (
      <>
        <div className="btns">
          <button className="btn primary" disabled={disabled || !!busy || waiting} onClick={load}>
            {busy === "preview" || waiting ? (
              <>
                <span className="spinner" /> Working out where they go…
              </>
            ) : (
              `Preview changes to ${cvName}`
            )}
          </button>
          {editHref && (
            <a className="linkish" href={editHref}>
              or edit it by hand
            </a>
          )}
        </div>
        {(busy === "preview" || waiting) && <div className="muted small">About 10 to 20 seconds, on the server: you can leave this page. Nothing is saved until you click Save.</div>}
        {error && <div className="error">{error}</div>}
      </>
    );

  return (
    <div className="adjust-preview">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <b>Changes to {preview.cv.name}</b>
        <span className="muted small">Nothing is saved yet. Untick or edit any line.</span>
      </div>
      <ol className="adjust-list">
        {preview.edits.map((e) => (
          <li key={e.id} className={keep[e.id] ? "" : "off"}>
            <label className="adjust-head">
              <input type="checkbox" checked={!!keep[e.id]} onChange={(ev) => setKeep((k) => ({ ...k, [e.id]: ev.target.checked }))} />
              <span>
                <b>{e.requirement}</b>{" "}
                <span className="muted small">
                  · {e.action === "replace" ? "rewrites line" : "new line after"} {e.line} · from your {e.from_name}
                </span>
              </span>
            </label>
            {e.action === "replace" ? (
              <div className="diff-old small" aria-label="Removed">
                {e.anchor}
              </div>
            ) : (
              <div className="diff-ctx small" aria-label="After this line">
                {e.anchor}
              </div>
            )}
            <textarea
              className="diff-new"
              aria-label={e.action === "replace" ? "New wording" : "New line"}
              rows={2}
              value={texts[e.id] ?? e.text}
              disabled={!keep[e.id]}
              onChange={(ev) => setTexts((t) => ({ ...t, [e.id]: ev.target.value }))}
            />
            {e.fallback && <div className="small" style={{ color: "var(--warn-ink)" }}>The AI didn&apos;t place this one, so it goes at the end. Move it in the CV afterwards, or untick it.</div>}
            {e.warnings.length > 0 && (
              <ul className="tight small" style={{ color: "var(--warn-ink)", margin: 0 }}>
                {e.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {error && <div className="error">{error}</div>}
      <div className="btns">
        <button className="btn primary" disabled={!kept.length || !!busy} onClick={() => save(false)}>
          {busy === "save" ? "Saving…" : `Save ${kept.length} change${kept.length === 1 ? "" : "s"} to ${preview.cv.name}`}
        </button>
        <button className="btn" disabled={!kept.length || !!busy} onClick={() => save(true)}>
          Save as a new CV
        </button>
        <button
          className="btn"
          disabled={!!busy}
          onClick={() => {
            markHandled(task?.id);
            setPreview(null);
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
