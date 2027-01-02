"use client";
import { useState } from "react";
import { normalize } from "@/lib/grounding";
import type { MasterItem } from "@/lib/master";
import type { RowFeedback } from "@/lib/schemas";
import { supabase } from "@/lib/supabase-client";
import { callJson } from "./api";

/** The project your note most likely belongs to: the most shared words with its title, role and points. */
export function guessItem(items: MasterItem[], text: string): MasterItem | undefined {
  const words = new Set(normalize(text).split(" ").filter((w) => w.length > 3));
  let best: MasterItem | undefined;
  let bestScore = 0;
  for (const it of items) {
    const hay = new Set(normalize([it.org, it.title, it.role?.text, ...it.points.map((p) => p.text), ...it.bestFor].join(" ")).split(" "));
    const score = [...words].filter((w) => hay.has(w)).length;
    if (score > bestScore) {
      best = it;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Your note on a requirement, offered to your Career Master. You choose the project it belongs
 * under and the exact wording; nothing is saved until you click. The Master keeps every version,
 * so this can be undone in My CV → Career Master → Version history.
 */
export function AddToMaster({ jobId, reqKey, note, disabled, onAdded }: { jobId: string; reqKey: string; note: RowFeedback; disabled?: boolean; onAdded: () => void }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<MasterItem[] | null>(null);
  const [itemId, setItemId] = useState("");
  const [text, setText] = useState(note.comment);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (note.in_master)
    return (
      <div className="small muted">
        ✓ In your Career Master under <b>{note.in_master.item}</b>
        {note.in_master.version ? ` (version ${note.in_master.version})` : ""}.{" "}
        <a href="?tab=cv&cv=master">Open it</a>
      </div>
    );

  async function start() {
    setOpen(true);
    setError("");
    if (items) return;
    const { data, error } = await supabase().from("career_master").select("data").maybeSingle();
    if (error) return setError(error.message);
    const list = ((data?.data as { master?: { items?: MasterItem[] } } | null)?.master?.items ?? []) as MasterItem[];
    setItems(list);
    setItemId(guessItem(list, `${note.comment} ${note.req_text}`)?.id ?? list[0]?.id ?? "");
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      await callJson("/api/master/add-point", { itemId, text: text.trim(), confirm, jobId, reqKey });
      setOpen(false);
      onAdded();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!open)
    return (
      <button className="linkish small" disabled={disabled || !note.comment.trim()} onClick={start} title="Add this to your private Career Master, so every future check can use it">
        Add to Career Master
      </button>
    );

  const sections = items ? [...new Set(items.map((i) => i.section))] : [];
  const chosen = items?.find((i) => i.id === itemId);
  return (
    <div className="master-add">
      <b className="small">Add to your Career Master</b>
      {items === null ? (
        <span className="muted small">Loading your Master…</span>
      ) : items.length === 0 ? (
        <span className="muted small">
          Your Career Master has no projects yet. <a href="?tab=cv&cv=master">Add it in My CV</a>.
        </span>
      ) : (
        <>
          <label className="small">
            Under
            <select value={itemId} onChange={(e) => setItemId(e.target.value)}>
              {sections.map((s) => (
                <optgroup key={s} label={s}>
                  {items
                    .filter((i) => i.section === s)
                    .map((i) => (
                      <option key={i.id} value={i.id}>
                        {[i.org, i.title].filter(Boolean).join(" – ")}
                        {i.dates ? ` (${i.dates})` : ""}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="small">
            As this point
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} style={{ minHeight: 70, fontSize: 15 }} />
            <span className="hint">Write it the way you&apos;d say it in a CV: fit checks quote it as evidence.</span>
          </label>
          <label className="inline-field small" style={{ fontWeight: 400 }}>
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} /> Mark CONFIRM: keep it out of use until I tick it
          </label>
          {chosen && (
            <div className="muted small">
              Goes after the last point of <b>{[chosen.org, chosen.title].filter(Boolean).join(" – ")}</b>
              {chosen.points.length ? <> (after &ldquo;{chosen.points[chosen.points.length - 1].text.slice(0, 90).replace(/[.\s]+$/, "")}&rdquo;)</> : ""}. The version before stays in your history.
            </div>
          )}
        </>
      )}
      {error && <div className="error">{error}</div>}
      <div className="btns">
        <button className="btn sm primary" disabled={busy || !itemId || text.trim().length < 8} onClick={save}>
          {busy ? "Saving…" : "Save to Career Master"}
        </button>
        <button className="btn sm" disabled={busy} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
