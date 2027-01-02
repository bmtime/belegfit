"use client";
import { PageHeader } from "./ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { numberCv } from "@/lib/grounding";
import { isMissingSchema, MIGRATION_HINT } from "@/lib/runs";
import { supabase } from "@/lib/supabase-client";
import type { Cv } from "@/lib/types";
import { callJson, openOriginal, saveOriginal } from "./api";
import { track } from "./tasks";
import { CvPreview } from "./CvPreview";
import { MasterPanel } from "./MasterPanel";
import { lintText, shortNames, type WordingRules } from "@/lib/master";
import { unsupportedTerms } from "@/lib/tailor";
import { fileBase, TEMPLATES, toDoc, toDocx, toHtml, type TemplateId } from "@/lib/cv-export";
import type { MasterRow } from "@/lib/master-db";
import { parseFile } from "./api";

/**
 * Several named CVs (after migration 003), or the single old CV before it.
 */
export function CvView({ onSaved }: { onSaved: () => void }) {
  const [cvs, setCvs] = useState<Cv[] | null>(null);
  const [legacy, setLegacy] = useState(false);
  const [selected, setSelected] = useState<string | "new" | "master" | null>(null);
  const [error, setError] = useState("");
  const [master, setMaster] = useState<MasterRow | null>(null);
  const [noMasterTable, setNoMasterTable] = useState(false);
  const [bulk, setBulk] = useState("");
  const many = useRef<HTMLInputElement>(null);

  const loadMaster = useCallback(async () => {
    const { data, error } = await supabase().from("career_master").select("*").maybeSingle();
    if (error) setNoMasterTable(isMissingSchema(error.message));
    setMaster(data?.data?.master ? (data as MasterRow) : null);
  }, []);

  const load = useCallback(async (select?: string) => {
    const { data, error } = await supabase().from("cvs").select("*").order("is_default", { ascending: false }).order("updated_at", { ascending: false });
    if (error) {
      if (isMissingSchema(error.message)) setLegacy(true);
      else setError(error.message);
      setCvs([]);
      return;
    }
    const list = (data ?? []) as Cv[];
    setCvs(list);
    const want = select && (select === "master" || list.some((c) => c.id === select)) ? select : null;
    setSelected((cur) => want ?? (cur === "master" || (cur && cur !== "new" && list.some((c) => c.id === cur)) ? cur : list[0]?.id ?? "new"));
  }, []);

  useEffect(() => {
    // ?tab=cv&cv=<id> opens that CV (links from a job's decision card).
    load(new URLSearchParams(window.location.search).get("cv") ?? undefined);
    loadMaster();
  }, [load, loadMaster]);

  if (cvs === null) return <div className="muted">Loading…</div>;
  if (legacy) return <LegacyCv onSaved={onSaved} />;

  const cv = cvs.find((c) => c.id === selected) ?? null;

  async function saveCv(fields: { name: string; text: string }): Promise<string> {
    const { data: u } = await supabase().auth.getUser();
    let id: string;
    if (selected === "new" || !cv) {
      const { data, error } = await supabase()
        .from("cvs")
        .insert({ user_id: u.user?.id, name: fields.name, text: fields.text, is_default: cvs!.length === 0 })
        .select()
        .single();
      if (error) throw new Error(error.message);
      id = (data as Cv).id;
    } else {
      const { error } = await supabase().from("cvs").update({ ...fields, updated_at: new Date().toISOString() }).eq("id", cv.id);
      if (error) throw new Error(error.message);
      id = cv.id;
    }
    await load(id);
    onSaved();
    return id;
  }

  async function makeDefault(id: string) {
    setError("");
    // Clear the old default first: only one CV may be the default.
    const sb = supabase();
    const a = await sb.from("cvs").update({ is_default: false }).eq("is_default", true);
    const b = await sb.from("cvs").update({ is_default: true }).eq("id", id);
    if (a.error || b.error) setError((a.error ?? b.error)!.message);
    await load(id);
  }

  async function remove(id: string) {
    if (!window.confirm("Delete this CV? Jobs checked with it keep their reports.")) return;
    const { error } = await supabase().from("cvs").delete().eq("id", id);
    if (error) return setError(error.message);
    await load();
  }

  /** Several CV files at once. Names come from the file names, minus the part they all share. */
  async function uploadMany(files: File[]) {
    setError("");
    const bases = files.map((f) => f.name.replace(/\.[^.]+$/, ""));
    const names = shortNames(bases);
    const { data: u } = await supabase().auth.getUser();
    let added = 0;
    const skipped: string[] = [];
    let firstId: string | undefined;
    for (let i = 0; i < files.length; i++) {
      setBulk(`Reading ${i + 1} of ${files.length}: ${files[i].name}`);
      try {
        const p = await parseFile(files[i]);
        if (/not for submission|internal source document|career master|master inventory/i.test(p.text.slice(0, 600))) {
          skipped.push(`${files[i].name} looks like your Career Master: upload it under Career Master instead.`);
          continue;
        }
        const { data, error } = await supabase()
          .from("cvs")
          .insert({ user_id: u.user?.id, name: names[i], text: p.text, is_default: (cvs?.length ?? 0) + added === 0 })
          .select()
          .single();
        if (error) throw new Error(error.message);
        firstId ??= (data as Cv).id;
        await saveOriginal((data as Cv).id, files[i]).catch(() => false);
        added++;
      } catch (e) {
        skipped.push(`${files[i].name}: ${(e as Error).message}`);
      }
    }
    setBulk(`Added ${added} CV${added === 1 ? "" : "s"}.${skipped.length ? " " + skipped.join(" ") : ""}`);
    await load(firstId);
    if (many.current) many.current.value = "";
  }

  return (
    <>
      <PageHeader
        title="My CV"
        sub="One CV per kind of role, plus your LinkedIn profile and your private Career Master. Every fit check looks at all of them."
        actions={
          <>
            <input
              ref={many}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md"
              style={{ display: "none" }}
              onChange={(e) => e.target.files?.length && uploadMany([...e.target.files])}
            />
            <button className="btn" onClick={() => many.current?.click()} title="Pick several PDF or Word files; each becomes a CV">
              Upload several
            </button>
            <button className="btn primary" aria-pressed={selected === "new"} onClick={() => setSelected("new")}>
              + New CV
            </button>
          </>
        }
      />

      <div className="doc-pick" role="tablist" aria-label="Your CVs">
        <div className="doc-group">
          <span className="doc-group-l">Private</span>
          <button role="tab" className="pill" aria-pressed={selected === "master"} aria-selected={selected === "master"} onClick={() => setSelected("master")} title="Your private full inventory, never sent as a CV">
            Career Master
            {!master && <b>add</b>}
          </button>
        </div>
        {(
          [
            ["CVs", cvs.filter((c) => !/tailored|linkedin/i.test(c.name))],
            ["Tailored", cvs.filter((c) => /tailored/i.test(c.name))],
            ["Reference", cvs.filter((c) => /linkedin/i.test(c.name) && !/tailored/i.test(c.name))],
          ] as const
        )
          .filter(([, list]) => list.length)
          .map(([label, list]) => (
            <div key={label} className="doc-group">
              <span className="doc-group-l">{label}</span>
              {list.map((c) => (
                <button key={c.id} role="tab" className="pill" aria-pressed={selected === c.id} aria-selected={selected === c.id} onClick={() => setSelected(c.id)}>
                  {c.name.replace(/\s*\(tailored\)\s*$/i, "")}
                  {c.is_default && <b title="Used when you don't choose one">default</b>}
                </button>
              ))}
            </div>
          ))}
      </div>
      {bulk && <div className="small" style={{ color: "var(--accent-ink)" }}>{bulk}</div>}
      {error && <div className="error">{error}</div>}

      {selected === "master" ? (
        <MasterPanel row={master} missingTable={noMasterTable} onChange={loadMaster} />
      ) : (
      <>

      <CvEditor
        key={selected ?? "none"}
        initialName={cv?.name ?? (cvs.length === 0 ? "Main CV" : "")}
        initialText={cv?.text ?? ""}
        savedAt={cv?.updated_at ?? null}
        isNew={!cv}
        onSave={saveCv}
        extra={
          cv && (
            <>
              {!cv.is_default && (
                <button className="btn sm" onClick={() => makeDefault(cv.id)}>
                  Make default
                </button>
              )}
              <button className="btn sm danger" onClick={() => remove(cv.id)}>
                Delete
              </button>
            </>
          )
        }
        rules={master?.data.rules ?? null}
        file={cv ? { id: cv.id, path: cv.file_path ?? null, name: cv.file_name ?? null, supported: cv.file_path !== undefined } : null}
        onFileSaved={() => load(cv?.id)}
        sources={/tailored/i.test(cv?.name ?? "") ? [master?.text ?? "", ...cvs.filter((c) => c.id !== cv?.id).map((c) => c.text)] : null}
      />
      </>
      )}

      {!cvs.some((c) => /linkedin/i.test(c.name)) && (
      <details className="card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>Add your LinkedIn profile</summary>
        <b className="small">Quick: LinkedIn&apos;s PDF</b>
        <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>
            On linkedin.com, open your profile, click <b>Resources</b> (or <b>More</b>), then <b>Save to PDF</b>.
          </li>
          <li>
            Here, click <b>+ New CV</b>, name it &ldquo;LinkedIn&rdquo;, click <b>Upload PDF or Word</b>, check the result and save. No tidying needed: jobs, companies, dates and descriptions are read by the PDF&apos;s layout.
          </li>
        </ol>
        <p className="muted small" style={{ margin: 0 }}>
          LinkedIn&apos;s PDF only includes your top 3 skills and no dates for your degrees. Add those by hand in Edit, or use the full export below.
        </p>
        <b className="small">Complete: LinkedIn&apos;s data export</b>
        <ol style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>
          <li>
            On linkedin.com, open <b>Settings</b> → <b>Data privacy</b> → <b>Download my data</b>, choose <b>Download larger data archive</b> and click <b>Request archive</b>. It can take up to a day.
          </li>
          <li>
            Download the .zip without unzipping it. Here, open your LinkedIn CV, click <b>Edit</b>, then <b>Upload PDF or Word</b> and choose the .zip.
          </li>
        </ol>
        <p className="muted small" style={{ margin: 0 }}>
          It has all your skills, degree dates and certifications. The .zip is read in your browser: only the profile files are used, and your messages and connections never leave your device.
        </p>
      </details>
      )}
    </>
  );
}

function CvEditor({
  initialName,
  initialText,
  savedAt,
  isNew,
  onSave,
  extra,
  rules,
  sources,
  file,
  onFileSaved,
}: {
  initialName: string;
  initialText: string;
  savedAt: string | null;
  isNew: boolean;
  onSave: (f: { name: string; text: string }) => Promise<string>;
  extra?: React.ReactNode;
  rules?: WordingRules | null;
  sources?: string[] | null;
  file?: { id: string; path: string | null; name: string | null; supported: boolean } | null;
  onFileSaved?: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [text, setText] = useState(initialText);
  const [status, setStatus] = useState(savedAt ? `Last saved ${new Date(savedAt).toLocaleString("en-GB")}` : "");
  const [busy, setBusy] = useState<"" | "upload" | "tidy" | "save">("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [undo, setUndo] = useState<string | null>(null);
  const [dropped, setDropped] = useState<string[]>([]);
  const [mode, setMode] = useState<"view" | "edit">(initialText.trim() ? "view" : "edit");
  const [showLines, setShowLines] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);

  async function importLinkedIn(f: File) {
    setBusy("upload");
    setError("");
    setNote("");
    setDropped([]);
    try {
      // Read in the browser: only the profile files are used, nothing else in the export is uploaded.
      const { importLinkedInZip } = await import("@/lib/linkedin-export");
      const r = importLinkedInZip(new Uint8Array(await f.arrayBuffer()));
      setUndo(text);
      setText(r.text);
      if (!name.trim()) setName("LinkedIn");
      const n = (k: string, one: string, many = one + "s") => (r.found[k] ? `${r.found[k]} ${r.found[k] === 1 ? one : many}` : "");
      const got = [n("positions", "position"), n("education", "school"), n("skills", "skill"), n("languages", "language"), n("certifications", "certification"), n("projects", "project")].filter(Boolean).join(", ");
      const miss = r.missing.length
        ? ` Not in this export: ${r.missing.join(", ")}. Request the larger data archive on LinkedIn, which has everything.`
        : "";
      setNote(`Imported ${got || "your profile"} from LinkedIn. Only profile files were read; messages, connections and other files in the export were skipped.${miss} Check it, then save.`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function upload(f: File) {
    if (/\.zip$/i.test(f.name) || f.type.includes("zip")) return importLinkedIn(f);
    setBusy("upload");
    setError("");
    setNote("");
    setDropped([]);
    try {
      const { data } = await supabase().auth.getSession();
      const body = new FormData();
      body.append("file", f);
      const res = await fetch("/api/parse-cv", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body });
      const json = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
      if (!res.ok) throw new Error(json.error ?? `Server error ${res.status}`);
      setUndo(text);
      setText(json.text);
      setPendingFile(f);
      if (!name.trim()) setName(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").slice(0, 60));
      setNote(
        json.layout === "linkedin"
          ? "Recognised LinkedIn's PDF: jobs, companies, dates and descriptions were read by layout, so no tidying is needed. Note that LinkedIn's PDF itself only lists your top 3 skills and no education dates; its data export (see below) has everything. Check it, then save."
          : json.format === "pdf"
          ? `Read ${json.pages ?? ""} page${json.pages === 1 ? "" : "s"} from the PDF. PDFs often come out jumbled: check it, or click Tidy with AI. Then save.`
          : "Read from the file. Check it, then save.",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function tidy() {
    setBusy("tidy");
    setError("");
    setNote("");
    try {
      const r = await track("Tidy with AI", callJson<{ text: string; dropped: string[] }>("/api/tidy-cv", { text }), { detail: name || undefined });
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

  async function save() {
    if (!name.trim()) return setError("Give this CV a name, for example “Product Owner”.");
    setBusy("save");
    setError("");
    try {
      const id = await onSave({ name: name.trim(), text });
      let kept = "";
      if (pendingFile && id) {
        kept = (await saveOriginal(id, pendingFile).catch(() => false))
          ? ` The original file (${pendingFile.name}) is kept too.`
          : " The original file couldn't be kept: file storage isn't set up yet.";
        setPendingFile(null);
      }
      setStatus(`Saved.${kept}`);
      setMode("view");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  const unsaved = text !== initialText || name !== initialName;

  const toggle = (
    <div className="toolbar">
      <div className="toolbar-left">
      <div className="seg-tabs" role="group" aria-label="View or edit this CV">
        <button aria-pressed={mode === "view"} onClick={() => setMode("view")} disabled={!text.trim()}>
          View
        </button>
        <button aria-pressed={mode === "edit"} onClick={() => setMode("edit")}>
          Edit
        </button>
      </div>
      {mode === "view" && (
        <label style={{ flexDirection: "row", alignItems: "center", gap: 8, fontWeight: 400 }} className="small" title="The line numbers fit reports point to">
          <input type="checkbox" checked={showLines} onChange={(e) => setShowLines(e.target.checked)} />
          Line numbers
        </label>
      )}
      </div>
      <div className="toolbar-right">
        {mode === "view" && status && <span className="muted small">{status}</span>}
        {extra}
      </div>
    </div>
  );

  if (mode === "view" && text.trim()) {
    return (
      <>
        {toggle}
        {unsaved && <div className="panel-warn small">You have changes that aren&apos;t saved yet. Switch to Edit to save them.</div>}
        <Downloads text={text} cvName={name} file={file ?? null} onFileSaved={onFileSaved} />
        <WordingCheck text={text} rules={rules ?? null} />
        {sources && <SourceCheck text={text} sources={sources} />}
        <CvPreview text={text} cvName={name} showLines={showLines} />
        <p className="muted small" style={{ margin: 0 }}>
          {numberCv(text).length} lines. This view only rearranges your own lines: if a heading or date is grouped oddly, put it on its own line in Edit.
        </p>
      </>
    );
  }

  return (
    <>
    {toggle}
    <div className="card">
      <label>
        Name
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Product Owner, AI Engineer, LinkedIn" maxLength={60} />
      </label>
      <div className="btns">
        <input
          ref={fileInput}
          type="file"
          accept=".pdf,.docx,.txt,.md,.zip,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,application/zip"
          style={{ display: "none" }}
          onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
        />
        <button className="btn" disabled={!!busy} onClick={() => fileInput.current?.click()}>
          {busy === "upload" ? "Reading file…" : "Upload PDF or Word"}
        </button>
        <button className="btn" disabled={!!busy || text.trim().length < 50} onClick={tidy} title="Puts one point per line. Every line is checked against your original.">
          {busy === "tidy" ? "Tidying…" : "Tidy with AI"}
        </button>
        {undo !== null && (
          <button className="btn" disabled={!!busy} onClick={() => { setText(undo); setUndo(null); setNote(""); setDropped([]); }}>
            Undo
          </button>
        )}
      </div>
      <label>
        CV text
        <textarea id="cv" value={text} onChange={(e) => setText(e.target.value)} style={{ minHeight: 420 }} placeholder="Paste your CV here, or upload it above. One point per line works best." />
      </label>
      {note && <div className="small" style={{ color: "var(--accent-ink)" }}>{note}</div>}
      {dropped.length > 0 && (
        <details className="panel-warn">
          <summary style={{ cursor: "pointer", fontWeight: 600 }}>Lines left out ({dropped.length})</summary>
          <ul className="tight small">{dropped.map((d, i) => <li key={i}>{d}</li>)}</ul>
          <div className="small">If one of these matters, copy the original wording back in by hand.</div>
        </details>
      )}
      {error && <div className="error">{error}</div>}
      <div className="btns" style={{ alignItems: "center" }}>
        <button className="btn primary" onClick={save} disabled={!!busy || !unsaved || !text.trim()}>
          {busy === "save" ? "Saving…" : isNew ? "Save new CV" : "Save CV"}
        </button>
        <span className="muted small">
          {numberCv(text).length} lines · {unsaved ? "Not saved yet" : status}
        </span>
      </div>
      {!isNew && <div className="muted small">Fit reports don&apos;t change when you edit a CV. Re-run a job to use the new version.</div>}
    </div>
    </>
  );
}

/** Before migration 003: one CV in the old table. */
function LegacyCv({ onSaved }: { onSaved: () => void }) {
  const [row, setRow] = useState<{ text: string; updated_at: string } | null | undefined>(undefined);
  useEffect(() => {
    supabase().from("cv").select("text, updated_at").maybeSingle().then(({ data }) => setRow(data ?? null));
  }, []);
  if (row === undefined) return <div className="muted">Loading…</div>;
  return (
    <>
      <div>
        <h1>My CV</h1>
        <p className="muted small" style={{ margin: "6px 0 0", maxWidth: 760 }}>
          To keep several CVs, {MIGRATION_HINT.charAt(0).toLowerCase() + MIGRATION_HINT.slice(1)}
        </p>
      </div>
      <CvEditor
        initialName="My CV"
        initialText={row?.text ?? ""}
        savedAt={row?.updated_at ?? null}
        isNew={false}
        onSave={async ({ text }) => {
          const { data: u } = await supabase().auth.getUser();
          const { error } = await supabase().from("cv").upsert({ user_id: u.user?.id, text, updated_at: new Date().toISOString() });
          if (error) throw new Error(error.message);
          setRow({ text, updated_at: new Date().toISOString() });
          onSaved();
          return "";
        }}
      />
    </>
  );
}

function WordingCheck({ text, rules }: { text: string; rules: WordingRules | null }) {
  if (!rules) return null;
  const issues = lintText(text, rules);
  if (!issues.length) return <div className="muted small">Wording check: nothing against your Career Master&apos;s rules.</div>;
  return (
    <details className="panel-warn" open>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>
        Wording check: {issues.length} thing{issues.length > 1 ? "s" : ""} your Career Master says not to write
      </summary>
      <ul className="tight small">
        {issues.map((x, i) => (
          <li key={i}>
            <b>&ldquo;{x.match}&rdquo;</b> in &ldquo;{x.excerpt}&rdquo;. {x.reason}
            {x.instead ? ` Instead: ${x.instead}.` : ""}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** For tailored CVs: specific terms that appear in none of your own material. */
function SourceCheck({ text, sources }: { text: string; sources: string[] }) {
  const missing = unsupportedTerms(text, sources);
  if (!missing.length) return <div className="muted small">Source check: every number, tool and name here is in your Career Master or your other CVs.</div>;
  return (
    <div className="panel-warn small">
      <b>Source check:</b> not found in your Career Master or other CVs: {missing.join(", ")}. Check these before you send this CV.
    </div>
  );
}

/** Download this CV as Word or PDF in a template, and open the original file you uploaded. */
export function Downloads({ text, cvName, file, onFileSaved }: { text: string; cvName: string; file: { id: string; path: string | null; name: string | null; supported: boolean } | null; onFileSaved?: () => void }) {
  const [tpl, setTpl] = useState<TemplateId>("modern");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const attach = useRef<HTMLInputElement>(null);
  const doc = toDoc(text);
  const base = fileBase(doc, cvName);

  async function word() {
    setBusy("word");
    setMsg("");
    try {
      const blob = await toDocx(doc, tpl);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${base}.docx`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  function pdf() {
    const w = window.open("", "_blank");
    if (!w) return setMsg("Your browser blocked the new window. Allow pop-ups for Belegfit and try again.");
    // The browser names the PDF after the page title.
    w.document.write(toHtml(doc, tpl, base).replace("</body>", "<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body>"));
    w.document.close();
  }

  async function attachOriginal(f: File) {
    if (!file) return;
    setBusy("attach");
    setMsg("");
    try {
      const ok = await saveOriginal(file.id, f);
      setMsg(ok ? `Kept ${f.name} as the original.` : "File storage isn't set up yet (database script 006).");
      onFileSaved?.();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy("");
      if (attach.current) attach.current.value = "";
    }
  }

  return (
    <div className="card downloads">
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <b style={{ marginRight: 4 }}>Download</b>
        <div className="tpl-pick" role="radiogroup" aria-label="Template">
          {TEMPLATES.map((t) => (
            <button key={t.id} role="radio" aria-checked={tpl === t.id} className={tpl === t.id ? "pill on" : "pill"} title={t.hint} onClick={() => { setTpl(t.id); setPreview(true); }}>
              {t.label}
            </button>
          ))}
        </div>
        <button className="btn" onClick={() => setPreview((p) => !p)}>
          {preview ? "Hide preview" : "Show preview"}
        </button>
        <button
          className="btn"
          onClick={() => {
            const w = window.open("", "_blank");
            if (!w) return setMsg("Your browser blocked the new window. Allow pop-ups for Belegfit and try again.");
            w.document.write(toHtml(doc, tpl, base));
            w.document.close();
          }}
        >
          Full size
        </button>
        <button className="btn primary" disabled={!!busy} onClick={word}>
          {busy === "word" ? "Making…" : "Word (.docx)"}
        </button>
        <button className="btn" onClick={pdf} title="Opens a print-ready page: choose Save as PDF">
          PDF
        </button>
      </div>
      <div className="row muted small" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {file?.path ? (
          <>
            Original file: <b>{file.name}</b>
            <button className="linkish small" onClick={() => openOriginal(file.path!).catch((e: Error) => setMsg(e.message))}>
              Open
            </button>
          </>
        ) : file?.supported ? (
          <>No original file kept for this CV.</>
        ) : (
          <>Keeping the original file needs a small database update (script 006).</>
        )}
        {file?.supported && (
          <>
            <input ref={attach} type="file" accept=".pdf,.docx" style={{ display: "none" }} onChange={(e) => e.target.files?.[0] && attachOriginal(e.target.files[0])} />
            <button className="linkish small" disabled={!!busy} onClick={() => attach.current?.click()}>
              {file.path ? "Replace original" : "Attach original"}
            </button>
          </>
        )}
        <span>
          {TEMPLATES.find((x) => x.id === tpl)?.hint}. PDF opens a print page: choose &ldquo;Save as PDF&rdquo;. Word matches this preview closely; fonts may
          differ slightly. Files are named {base}.
        </span>
      </div>
      {msg && <div className="small" style={{ color: "var(--accent-ink)" }}>{msg}</div>}
      {preview && <iframe title="Preview" className="cv-preview-frame" srcDoc={toHtml(doc, tpl, base)} />}
    </div>
  );
}
