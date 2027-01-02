"use client";
import { sameAd } from "@/lib/duplicates";
import { PageHeader } from "./ui";
import { useEffect, useRef, useState } from "react";
import { findUrl } from "@/lib/extract-ad";
import { supabase } from "@/lib/supabase-client";
import type { Job } from "@/lib/types";
import { callApi, callJson, fmtDate } from "./api";
import { enqueue, queueAvailable, track } from "./tasks";

export type Incoming = { text?: string; url?: string; from: "share" | "bookmark" };

export function CheckView({ onDone, incoming, jobs = [], onOpen }: { onDone: (job: Job) => void; incoming: Incoming | null; jobs?: Job[]; onOpen?: (id: string) => void }) {
  const [ad, setAd] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<"" | "check" | "fetch">("");
  const [queued, setQueued] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [cvs, setCvs] = useState<{ id: string; name: string; is_default: boolean }[]>([]);
  const [cvId, setCvId] = useState("");

  useEffect(() => {
    // Fails quietly before migration 003: then there is just one CV.
    supabase()
      .from("cvs")
      .select("id, name, is_default")
      .order("is_default", { ascending: false })
      .order("updated_at", { ascending: false })
      .then(({ data }) => {
        const list = (data ?? []) as { id: string; name: string; is_default: boolean }[];
        setCvs(list);
        // Default: the check looks at all your CVs and writes the report for the best fit.
      });
  }, []);

  async function readLink(link: string) {
    setBusy("fetch");
    setError("");
    setNote("");
    try {
      const r = await callJson<{ text: string; source: string; url: string }>("/api/fetch-ad", { url: link });
      setAd(r.text);
      setUrl(r.url);
      setNote(r.source === "jobposting" ? "Ad read from the page. Check it looks complete, then click Check fit." : "Read the whole page. Remove anything that isn't the ad if you like, then click Check fit.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  // A shared link or a page sent by the bookmark button.
  const handled = useRef<Incoming | null>(null);
  useEffect(() => {
    if (!incoming || handled.current === incoming) return;
    handled.current = incoming;
    const link = incoming.url || findUrl(incoming.text);
    const text = (incoming.text ?? "").trim();
    if (link) setUrl(link);
    if (text.length > 200) {
      setAd(text);
      setNote(incoming.from === "bookmark" ? "Ad text taken from the page. Check it, then click Check fit." : "Shared text added. Check it, then click Check fit.");
    } else if (link) {
      readLink(link);
    }
  }, [incoming]); // eslint-disable-line react-hooks/exhaustive-deps

  async function paste() {
    setError("");
    setNote("");
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (!t) return setError("Nothing copied yet. On the job site, select the ad text (or copy its link), copy it, then click Paste copied ad.");
      const link = findUrl(t);
      if (link && t.length < link.length + 40) {
        setUrl(link);
        readLink(link);
      } else {
        setAd(t);
        setNote("Pasted. Check it looks complete, then click Check fit.");
      }
    } catch {
      setError("Your browser didn't allow reading the clipboard. Tap and hold in the box below and choose Paste.");
    }
  }

  // The same ad under another link (/en-US/, ?source=LinkedIn) is the same ad.
  const already = sameAd(jobs, url);

  async function check() {
    const link = url.trim() || findUrl(ad) || "";
    if (!link && !window.confirm("No link to the ad. Without it you may not find the ad again to apply. Check anyway? You can add the link on the report later.")) return;
    setBusy("check");
    setError("");
    try {
      const firstLine = ad.split("\n").map((l) => l.trim()).find(Boolean)?.slice(0, 60);
      const body = { ad, url: link || undefined, cvId: cvId || undefined };
      if (queueAvailable()) {
        // The check runs on the server: the form is free for the next ad straight away.
        await enqueue([{ kind: "check", label: "Fit check", detail: firstLine, payload: body }]);
        setAd("");
        setUrl("");
        setNote("");
        setQueued((q) => [firstLine || "Job ad", ...q].slice(0, 5));
      } else {
        const { job } = await track("Fit check", callApi("/api/check", body), { detail: firstLine, kind: "check", jobOf: (r) => r.job.id });
        setAd("");
        setUrl("");
        setNote("");
        onDone(job);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  return (
    <>
      <PageHeader title="Check a job" sub="Paste the ad text or a link, in any language. The check compares it with all your CVs and your Career Master." />
      <div className="card">
        <label>
          <span>
            Link to the ad <span className="muted small" style={{ fontWeight: 400 }}>· kept, to find the ad again when you apply</span>
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <input id="url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" style={{ flex: 1 }} />
            <button className="btn" style={{ flex: "none" }} disabled={!!busy || !/^https?:\/\/.+\..+/.test(url)} onClick={(e) => { e.preventDefault(); readLink(url); }}>
              {busy === "fetch" ? "Reading…" : "Read ad"}
            </button>
          </div>
        </label>
        <div className="field-head">
          <label htmlFor="ad">Job ad</label>
          <button className="btn sm" onClick={paste} disabled={!!busy} title="Copy the ad's text or its link on the job site, then click this. A link is read for you.">
            Paste copied ad
          </button>
        </div>
        <label>
          <span className="sr-only">Job ad text</span>
          <textarea id="ad" value={ad} onChange={(e) => setAd(e.target.value)} style={{ minHeight: 320 }} placeholder="Paste the job ad here, or read it from the link above" />
        </label>
        {note && <div className="small" style={{ color: "var(--accent-ink)" }}>{note}</div>}
        <div className="form-foot">
        {cvs.length > 1 && (
          <label className="inline-field">
            Report for
            <select value={cvId} onChange={(e) => setCvId(e.target.value)}>
              <option value="">Best fit (checks all your CVs)</option>
              {cvs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.is_default ? " (default)" : ""}
                </option>
              ))}
            </select>
          </label>
        )}
          <button className="btn primary" onClick={check} disabled={!!busy || ad.trim().length < 20}>
            {busy === "check" ? "Adding…" : already ? "Check again anyway" : "Check fit"}
          </button>
        </div>
        {already && (
          <div className="panel-warn small dup-bar">
            <span>
              <b>You already checked this ad</b> on {fmtDate(already.created_at)}: {already.title || "Untitled role"}
              {already.company ? ` at ${already.company}` : ""}. Checking again makes a second copy.
            </span>
            {onOpen && (
              <button className="btn sm" onClick={() => onOpen(already.id)}>
                Open it
              </button>
            )}
          </div>
        )}
        {queued.length > 0 && (
          <div className="panel-info small" style={{ alignItems: "flex-start", flexDirection: "column", gap: 4 }}>
            <b>Added to your queue: {queued[0]}</b>
            <span>
              It runs on the server, about half a minute. Paste the next ad, change page or close the tab: <b>Tasks</b> at the top shows when it&apos;s ready, with
              a link to the job.
            </span>
          </div>
        )}
        {error && <div className="error">{error}</div>}
      </div>

      <FasterWays />
    </>
  );
}

/** The bookmark button's code. It runs on the job site's page, so it is plain, self-contained JavaScript. */
function bookmarkletSource(origin: string): string {
  const code = `(()=>{const A=${JSON.stringify(origin)};let t=String(getSelection()).trim();
if(t.length<200){let jp=null;const f=d=>Array.isArray(d)?d.map(f).find(Boolean):d&&typeof d==="object"?([].concat(d["@type"]).includes("JobPosting")?d:d["@graph"]?f(d["@graph"]):null):null;
document.querySelectorAll('script[type="application/ld+json"]').forEach(s=>{try{jp=jp||f(JSON.parse(s.textContent))}catch(e){}});
if(jp&&jp.description){const doc=new DOMParser().parseFromString(String(jp.description).replace(/<li[^>]*>/gi,"\\n- ").replace(/<(br|\\/p|\\/div|\\/h\\d)[^>]*>/gi,"\\n"),"text/html");
t=[jp.title,jp.hiringOrganization&&jp.hiringOrganization.name,doc.body.textContent].filter(Boolean).join("\\n\\n")}else{t=document.body.innerText}}
const w=open(A+"/?from=bookmark","belegfit");if(!w){alert("Allow pop-ups for this site to send ads to Belegfit.");return}
const m={type:"belegfit-ad",text:t.slice(0,40000),url:location.href};let n=0;
const i=setInterval(()=>{try{w.postMessage(m,A)}catch(e){}if(++n>60)clearInterval(i)},500);
addEventListener("message",e=>{if(e.origin===A&&e.data==="belegfit-ack")clearInterval(i)})})()`;
  return "javascript:" + encodeURIComponent(code.replace(/\n/g, ""));
}

function FasterWays() {
  const link = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState("");
  useEffect(() => {
    // React won't render a javascript: link itself, so it is set here.
    link.current?.setAttribute("href", bookmarkletSource(window.location.origin));
  }, []);

  return (
    <details className="card">
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>Faster ways to add an ad</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div>
          <b>On a computer: the bookmark button</b>
          <p style={{ margin: "4px 0 8px" }}>
            Drag this button to your bookmarks bar. On any job page, click it, and Belegfit opens with the ad. Select part of the page first to send only that part.
          </p>
          <div className="btns" style={{ alignItems: "center" }}>
            <a ref={link} className="btn primary" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }} onClick={(e) => e.preventDefault()}>
              + Belegfit
            </a>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(bookmarkletSource(window.location.origin));
                  setCopied("Copied. Make a new bookmark and paste this as its address.");
                } catch {
                  setCopied("Copy failed. Drag the button instead.");
                }
              }}
            >
              Copy bookmark code
            </button>
          </div>
          {copied && <div className="muted small" style={{ marginTop: 6 }}>{copied}</div>}
        </div>
        <div>
          <b>On Android: share to Belegfit</b>
          <p style={{ margin: "4px 0 0" }}>
            Install Belegfit first: Chrome menu → <b>Install app</b>. Then, in any app, tap <b>Share</b> on a job ad and choose Belegfit.
          </p>
        </div>
        <div>
          <b>On iPhone: copy, then paste</b>
          <p style={{ margin: "4px 0 0" }}>
            iPhones don&apos;t let web apps appear in the share menu. Copy the ad&apos;s link or text, open Belegfit from your Home Screen, and tap <b>Paste copied ad</b>.
          </p>
        </div>
        <p className="muted small" style={{ margin: 0 }}>
          Reading from a link works on most company career pages. LinkedIn and some job boards block it. Then copy the text instead.
        </p>
      </div>
    </details>
  );
}
