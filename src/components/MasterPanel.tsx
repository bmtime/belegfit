"use client";
import { useRef, useState } from "react";
import { confirmList, type ConsistencyReport, type MasterItem, type WordingRules } from "@/lib/master";
import type { MasterRow } from "@/lib/master-db";
import { MIGRATION_HINT } from "@/lib/runs";
import { supabase } from "@/lib/supabase-client";
import { callJson, parseFile } from "./api";
import { track } from "./tasks";

export function MasterPanel({ row, missingTable, onChange }: { row: MasterRow | null; missingTable: boolean; onChange: () => Promise<void> }) {
  const [busy, setBusy] = useState<"" | "upload" | "compare" | "save">("");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const file = useRef<HTMLInputElement>(null);

  async function upload(f: File) {
    setBusy("upload");
    setError("");
    setNote("");
    try {
      const p = await parseFile(f);
      await track("Reading your Career Master", callJson("/api/master/import", { text: p.text }));
      await onChange();
      setNote("Read your Career Master. Check the points waiting for your OK and the wording rules below.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      if (file.current) file.current.value = "";
    }
  }

  async function saveText() {
    setBusy("save");
    setError("");
    setNote("");
    try {
      await track("Reading your Career Master", callJson("/api/master/import", { text: draft }));
      await onChange();
      setEditing(false);
      setNote("Saved and read again. Points marked CONFIRM that you had ticked stay ticked.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function save(patch: Partial<Pick<MasterRow, "confirmed" | "data">>) {
    if (!row) return;
    setBusy("save");
    setError("");
    const { error } = await supabase().from("career_master").update({ ...patch, updated_at: new Date().toISOString() }).eq("user_id", row.user_id);
    if (error) setError(error.message);
    await onChange();
    setBusy("");
  }

  async function compare() {
    setBusy("compare");
    setError("");
    try {
      await track("Comparing CVs with your Master", callJson<{ report: ConsistencyReport }>("/api/master/consistency", {}));
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const uploader = (
    <>
      <input ref={file} type="file" accept=".docx,.pdf,.txt,.md" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <button className={row ? "btn" : "btn primary"} disabled={!!busy || missingTable} onClick={() => file.current?.click()}>
        {busy === "upload" ? "Reading…" : row ? "Replace with a new version" : "Upload Career Master (.docx or PDF)"}
      </button>
    </>
  );

  if (missingTable) return <div className="card"><b>Career Master</b><div className="muted small">{MIGRATION_HINT}</div></div>;

  if (!row) {
    return (
      <div className="card">
        <h2 style={{ margin: 0 }}>Career Master</h2>
        <p className="muted" style={{ margin: 0, maxWidth: 720 }}>
          Your private, complete inventory: every job and project, your role, and notes on what not to say. It&apos;s never used as a CV.
          Belegfit uses it to show what it covers that the chosen CV doesn&apos;t, to check drafts against your wording rules, and to compare dates and titles across your CVs.
        </p>
        <p className="muted small" style={{ margin: 0 }}>
          Works best with headings in capitals (EXPERIENCE, EDUCATION...), numbered projects, and lines starting &ldquo;Your role:&rdquo;, &ldquo;Best for:&rdquo; and &ldquo;Careful:&rdquo;. Write CONFIRM on anything you haven&apos;t checked yet.
        </p>
        <div className="btns">{uploader}</div>
        {error && <div className="error">{error}</div>}
      </div>
    );
  }

  const m = row.data.master;
  const toConfirm = confirmList(m);
  const ok = new Set(row.confirmed);
  const rules = row.data.rules;
  const report = row.data.consistency;

  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
          <div>
            <h2 style={{ margin: 0 }}>Career Master</h2>
            <div className="muted small">
              Private, never used as a CV · {m.employment.length} jobs · {m.items.length} projects and roles · {m.skills.length} skill areas · updated{" "}
              {new Date(row.updated_at).toLocaleDateString("en-GB")}
            </div>
          </div>
          <div className="btns">
            <button
              className="btn"
              disabled={!!busy}
              onClick={() => {
                setDraft(row.text);
                setEditing((e) => !e);
              }}
            >
              {editing ? "Close editor" : "Edit text"}
            </button>
            {uploader}
          </div>
        </div>
        {note && <div className="small" style={{ color: "var(--accent-ink)" }}>{note}</div>}
        {error && <div className="error">{error}</div>}
        {editing && (
          <>
            <p className="muted small" style={{ margin: 0 }}>
              Keep the layout so Belegfit can read it: headings in capitals, numbered projects, lines starting &ldquo;Your role:&rdquo;, &ldquo;Best
              for:&rdquo; or &ldquo;Careful:&rdquo;, and CONFIRM on anything unchecked. When you save, it&apos;s read again
              {row.data.rules_by === "you" ? "; your own wording rules are kept." : " and the wording rules are proposed again from your notes."}
            </p>
            <textarea value={draft} onChange={(e) => setDraft(e.target.value)} style={{ minHeight: 520, fontFamily: "inherit" }} aria-label="Career Master text" />
            <div className="btns" style={{ alignItems: "center" }}>
              <button className="btn primary" disabled={!!busy || draft === row.text || draft.trim().length < 200} onClick={saveText}>
                {busy === "save" ? "Saving…" : "Save and read again"}
              </button>
              <button className="btn" disabled={!!busy} onClick={() => setEditing(false)}>
                Cancel
              </button>
              <span className="muted small">{draft === row.text ? "No changes" : "Not saved yet"}</span>
            </div>
          </>
        )}
      </div>

      {toConfirm.length > 0 && (
        <div className="card">
          <b>Waiting for your OK ({toConfirm.length - toConfirm.filter((c) => ok.has(c.id)).length} of {toConfirm.length})</b>
          <p className="muted small" style={{ margin: 0 }}>
            Marked CONFIRM in your Master. Belegfit won&apos;t suggest these to employers until you tick them. The CONFIRM note itself is never used.
          </p>
          {toConfirm.map((c) => (
            <label key={c.id} style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, fontWeight: 400 }}>
              <input
                type="checkbox"
                checked={ok.has(c.id)}
                disabled={!!busy}
                onChange={(e) => save({ confirmed: e.target.checked ? [...row.confirmed, c.id] : row.confirmed.filter((x) => x !== c.id) })}
                style={{ marginTop: 3, width: 16, height: 16, flex: "none" }}
              />
              <span className="small">
                <b>{c.where}:</b> {c.text}
              </span>
            </label>
          ))}
        </div>
      )}

      <RulesCard rules={rules} by={row.data.rules_by} busy={!!busy} onSave={(r) => save({ data: { ...row.data, rules: r, rules_by: "you" } })} />

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
          <div>
            <b>Consistency with your CVs</b>
            <div className="muted small">Compares job titles, dates and schools in every CV, LinkedIn included, with the Master. One AI call per CV.</div>
          </div>
          <button className="btn" disabled={!!busy} onClick={compare}>
            {busy === "compare" ? "Comparing…" : report ? "Compare again" : "Compare my CVs"}
          </button>
        </div>
        {report && <Consistency report={report} />}
      </div>

      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>What Belegfit read from it</summary>
        {m.employment.length > 0 && (
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Title</th>
                  <th>Employer</th>
                </tr>
              </thead>
              <tbody>
                {m.employment.map((j, i) => (
                  <tr key={i}>
                    <td className="small">{j.period}</td>
                    <td>{j.title}</td>
                    <td className="small">{j.org}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {m.items.map((it) => (
          <Item key={it.id + it.section} it={it} ok={ok} />
        ))}
      </details>
    </>
  );
}

function Item({ it, ok }: { it: MasterItem; ok: Set<string> }) {
  return (
    <div style={{ borderTop: "1px solid var(--line2)", paddingTop: 10 }}>
      <div>
        <b>{[it.org, it.title].filter(Boolean).join(" – ")}</b> <span className="muted small">{it.meta || it.dates}</span>
      </div>
      {it.role && <div className="small"><span className="muted">Your role:</span> {it.role.text} {it.role.confirm && <Tag ok={ok.has(it.role.id)} />}</div>}
      {it.points.length > 0 && (
        <ul className="tight small">
          {it.points.map((p) => (
            <li key={p.id}>
              {p.text} {p.confirm && <Tag ok={ok.has(p.id)} />}
            </li>
          ))}
        </ul>
      )}
      {it.bestFor.length > 0 && <div className="small muted">Best for: {it.bestFor.join(", ")}</div>}
      {it.careful.map((c, i) => (
        <div key={i} className="small" style={{ color: "var(--warn-ink)" }}>
          Careful: {c}
        </div>
      ))}
    </div>
  );
}

const Tag = ({ ok }: { ok: boolean }) => (
  <span className={ok ? "chip matched" : "chip partial"} style={{ fontSize: 11 }}>
    {ok ? "confirmed" : "needs your OK"}
  </span>
);

function RulesCard({ rules, by, busy, onSave }: { rules: WordingRules; by: string; busy: boolean; onSave: (r: WordingRules) => void }) {
  const [phrase, setPhrase] = useState("");
  const [reason, setReason] = useState("");
  const [led, setLed] = useState(rules.led_only.join(", "));
  return (
    <div className="card">
      <b>Wording rules</b>
      <p className="muted small" style={{ margin: 0 }}>
        Checked in code on every cover letter, CV bullet and interview answer Belegfit writes, and on each of your CVs.{" "}
        {by === "ai" ? "Proposed by AI from your Careful notes and wording rules; each phrase was checked to be in your Master." : by === "you" ? "Edited by you." : "Read from your notes."}
      </p>
      {rules.avoid.length > 0 && (
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th style={{ width: "28%" }}>Don&apos;t write</th>
                <th>Why</th>
                <th style={{ width: 80 }} />
              </tr>
            </thead>
            <tbody>
              {rules.avoid.map((a, i) => (
                <tr key={a.phrase + i}>
                  <td><b>{a.phrase}</b></td>
                  <td className="small">
                    {a.reason}
                    {a.instead && <div className="muted">Instead: {a.instead}</div>}
                  </td>
                  <td>
                    <button className="linkish small" disabled={busy} onClick={() => onSave({ ...rules, avoid: rules.avoid.filter((_, k) => k !== i) })}>
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ flex: "1 1 180px" }}>
          Add a phrase
          <input type="text" value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="e.g. Power BI expert" />
        </label>
        <label style={{ flex: "2 1 260px" }}>
          Why
          <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I use Power BI, I'm not an expert" />
        </label>
        <button
          className="btn"
          disabled={busy || phrase.trim().length < 2}
          onClick={() => {
            onSave({ ...rules, avoid: [...rules.avoid, { phrase: phrase.trim(), reason: reason.trim() || "Your rule." }] });
            setPhrase("");
            setReason("");
          }}
        >
          Add
        </button>
      </div>
      <label>
        &ldquo;Led&rdquo; only when the sentence mentions one of these (comma-separated; empty means no limit)
        <div className="row" style={{ gap: 8 }}>
          <input type="text" value={led} onChange={(e) => setLed(e.target.value)} style={{ flex: 1 }} />
          <button
            className="btn"
            disabled={busy || led === rules.led_only.join(", ")}
            onClick={() => onSave({ ...rules, led_only: led.split(",").map((x) => x.trim()).filter(Boolean) })}
          >
            Save
          </button>
        </div>
      </label>
    </div>
  );
}

function Consistency({ report }: { report: ConsistencyReport }) {
  return (
    <>
      <div className="muted small">
        Checked {new Date(report.at).toLocaleString("en-GB")} ·{" "}
        {report.docs.map((d) => `${d.name}: ${d.issues === 0 ? "no differences" : `${d.issues} difference${d.issues > 1 ? "s" : ""}`}`).join(" · ")}
      </div>
      {report.issues.length === 0 ? (
        <div className="small">Everything matches your Master.</div>
      ) : (
        <div className="scroll">
          <table className="t">
            <thead>
              <tr>
                <th>CV</th>
                <th>What</th>
                <th>In the CV</th>
                <th>In your Master</th>
              </tr>
            </thead>
            <tbody>
              {report.issues.map((x, i) => (
                <tr key={i}>
                  <td className="small">{x.doc}</td>
                  <td className="small">{x.text}</td>
                  <td className="small">{x.doc_value}</td>
                  <td className="small">{x.master_value || <span className="muted">not there</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="muted small">Some differences may be on purpose, such as leaving &ldquo;Intern&rdquo; off. You decide which side to correct.</div>
    </>
  );
}
