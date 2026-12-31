"use client";
import { useEffect, useRef, useState } from "react";
import { numberCv } from "@/lib/grounding";
import { supabase } from "@/lib/supabase-client";
import { callJson } from "./api";

export function CvView({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState<"" | "upload" | "tidy" | "save">("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [undo, setUndo] = useState<string | null>(null);
  const [dropped, setDropped] = useState<string[]>([]);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase()
      .from("cv")
      .select("text, updated_at")
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setStatus(error.message);
        if (data) {
          setText(data.text);
          setSavedText(data.text);
          setStatus(`Last saved ${new Date(data.updated_at).toLocaleString("en-GB")}`);
        }
        setLoaded(true);
      });
  }, []);

  async function save() {
    setBusy("save");
    setStatus("Saving…");
    const { data: u } = await supabase().auth.getUser();
    const { error } = await supabase()
      .from("cv")
      .upsert({ user_id: u.user?.id, text, updated_at: new Date().toISOString() });
    setBusy("");
    if (error) setStatus(error.message);
    else {
      setSavedText(text);
      setStatus("Saved.");
      onSaved();
    }
  }

  async function upload(f: File) {
    setBusy("upload");
    setError("");
    setNote("");
    setDropped([]);
    try {
      const { data } = await supabase().auth.getSession();
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/parse-cv", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body,
      });
      const json = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
      if (!res.ok) throw new Error(json.error ?? `Server error ${res.status}`);
      setUndo(text);
      setText(json.text);
      setNote(
        json.format === "pdf"
          ? `Read ${json.pages ?? ""} page${json.pages === 1 ? "" : "s"} from the PDF. PDFs often come out jumbled: check it, or click Tidy with AI. Then save.`
          : "Read from the file. Check it, then save.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      if (file.current) file.current.value = "";
    }
  }

  async function tidy() {
    setBusy("tidy");
    setError("");
    setNote("");
    try {
      const r = await callJson<{ text: string; dropped: string[] }>("/api/tidy-cv", { text });
      setUndo(text);
      setText(r.text);
      setDropped(r.dropped);
      setNote(
        r.dropped.length
          ? `Tidied. ${r.dropped.length} line${r.dropped.length > 1 ? "s were" : " was"} left out because the AI changed the wording. See below. Check it, then save.`
          : "Tidied, and every line matches your original word for word. Check it, then save.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const lines = numberCv(text).length;
  const unsaved = loaded && text !== savedText;

  return (
    <>
      <div>
        <h1>Your CV</h1>
        <p className="muted" style={{ margin: "6px 0 0", maxWidth: 720 }}>
          Upload a PDF or Word file, or paste the text. Each line gets a number, and every match in a fit report points to one, so one point per line works best.
          Fit reports don&apos;t change when you edit this. Re-run a job to use the new version.
        </p>
      </div>
      <div className="card">
        <div className="btns">
          <input
            ref={file}
            type="file"
            accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"
            style={{ display: "none" }}
            onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
          />
          <button className="btn" disabled={!loaded || !!busy} onClick={() => file.current?.click()}>
            {busy === "upload" ? "Reading file…" : "Upload PDF or Word"}
          </button>
          <button className="btn" disabled={!loaded || !!busy || text.trim().length < 50} onClick={tidy} title="Puts one point per line. Every line is checked against your original.">
            {busy === "tidy" ? "Tidying…" : "Tidy with AI"}
          </button>
          {undo !== null && (
            <button
              className="btn"
              disabled={!!busy}
              onClick={() => {
                setText(undo);
                setUndo(null);
                setNote("");
                setDropped([]);
              }}
            >
              Undo
            </button>
          )}
        </div>
        <label>
          CV text
          <textarea
            id="cv"
            value={text}
            disabled={!loaded}
            onChange={(e) => setText(e.target.value)}
            style={{ minHeight: 420 }}
            placeholder="Paste your CV here, or upload it above"
          />
        </label>
        {note && <div className="small" style={{ color: "var(--accent-ink)" }}>{note}</div>}
        {dropped.length > 0 && (
          <details className="panel-warn">
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>Lines left out ({dropped.length})</summary>
            <ul className="tight small">
              {dropped.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
            <div className="small">If one of these matters, copy the original wording back in by hand.</div>
          </details>
        )}
        {error && <div className="error">{error}</div>}
        <div className="btns" style={{ alignItems: "center" }}>
          <button className="btn primary" onClick={save} disabled={!loaded || !!busy || !unsaved}>
            {busy === "save" ? "Saving…" : "Save CV"}
          </button>
          <span className="muted small">
            {lines} lines · {unsaved ? "Not saved yet" : status}
          </span>
        </div>
      </div>
    </>
  );
}
