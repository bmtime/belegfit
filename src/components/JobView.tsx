"use client";
import { useState } from "react";
import type { VerdictValue } from "@/lib/schemas";
import { STATUSES, type Job } from "@/lib/types";
import { callApi, deleteJob, fmtDate, totalMs, updateJob } from "./api";

const VERDICTS: VerdictValue[] = ["apply", "stretch", "skip"];

export function JobView({ job, onChange, onDeleted }: { job: Job; onChange: (j: Job) => void; onDeleted: () => void }) {
  const r = job.check_result;
  const [busy, setBusy] = useState<"" | "rerun" | "draft">("");
  const [error, setError] = useState("");

  async function run(kind: "rerun" | "draft", fn: () => Promise<{ job: Job }>) {
    setBusy(kind);
    setError("");
    try {
      onChange((await fn()).job);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy("");
    }
  }

  if (!r) return <div className="error">This job has no fit report yet.</div>;
  const reqs = r.extract.requirements;
  const byId = new Map(r.matches.map((m) => [m.req_id, m]));
  const n = Math.max(reqs.length, 1);

  return (
    <>
      <div className="row" style={{ alignItems: "flex-end", justifyContent: "space-between", gap: 16 }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <div className="muted small">
            Checked {fmtDate(job.created_at)} · {job.model} · prompts {job.prompt_version}
            {job.url && (
              <>
                {" · "}
                <a href={job.url.startsWith("http") ? job.url : undefined} target="_blank" rel="noreferrer">
                  original ad
                </a>
              </>
            )}
          </div>
          <h1>{r.extract.title || "Untitled role"}</h1>
          <div className="muted">{[r.extract.company, r.extract.location, r.extract.seniority].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="btns">
          <button className="btn" disabled={!!busy} onClick={() => run("rerun", () => callApi("/api/check", { ad: job.ad, url: job.url ?? undefined, jobId: job.id }))}>
            {busy === "rerun" ? "Re-running…" : "Re-run check"}
          </button>
          <button
            className="btn"
            onClick={async () => {
              if (window.confirm("Delete this job and its report?")) {
                await deleteJob(job.id);
                onDeleted();
              }
            }}
          >
            Delete
          </button>
        </div>
      </div>
      {error && <div className="error">{error}</div>}

      <div className="row">
        <div className="side">
          <div className="card">
            <div className="label">Agent&apos;s verdict</div>
            <div className={`verdict v-${r.verdict.verdict}`}>{r.verdict.verdict}</div>
            <p style={{ margin: 0 }}>{r.verdict.summary}</p>
            <div className="muted small">
              Confidence {Math.round(r.verdict.confidence * 100)}% · simple rule says <b>{r.rule_verdict}</b>
            </div>
            {(
              [
                ["Matched", r.counts.matched, "var(--accent)"],
                ["Partly matched", r.counts.partial, "#e8892b"],
                ["Missing", r.counts.missing, "var(--dark)"],
              ] as const
            ).map(([label, count, color]) => (
              <div key={label} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>{label}</span>
                  <b>{count}</b>
                </div>
                <div className="bar">
                  <div style={{ width: `${(count / n) * 100}%`, background: color }} />
                </div>
              </div>
            ))}
            {r.counts.downgraded > 0 && (
              <div className="small" style={{ color: "var(--warn-ink)" }}>
                {r.counts.downgraded} match{r.counts.downgraded > 1 ? "es" : ""} rejected: the quoted evidence isn&apos;t in your CV.
              </div>
            )}
          </div>

          {r.verdict.dont_claim.length > 0 && (
            <div className="panel-warn">
              <b>Don&apos;t claim</b>
              <ul className="tight small">{r.verdict.dont_claim.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}
          {r.verdict.questions_to_ask.length > 0 && (
            <div className="card">
              <b>Worth asking the recruiter</b>
              <ul className="tight small">{r.verdict.questions_to_ask.map((x, i) => <li key={i}>{x}</li>)}</ul>
            </div>
          )}

          <MyVerdict job={job} onChange={onChange} />

          <div className="muted small">
            Trace: {r.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s${t.retried ? " (retried)" : ""}`).join(" · ")} · total{" "}
            {(totalMs(r.trace) / 1000).toFixed(1)} s
          </div>
        </div>

        <div className="main">
          <h2>Requirement by requirement</h2>
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "32%" }}>Requirement</th>
                  <th scope="col" style={{ width: "10%" }}>Type</th>
                  <th scope="col" style={{ width: "14%" }}>Status</th>
                  <th scope="col" style={{ width: "44%" }}>Evidence in your CV</th>
                </tr>
              </thead>
              <tbody>
                {reqs.map((q) => {
                  const m = byId.get(q.id);
                  return (
                    <tr key={q.id}>
                      <th scope="row">
                        {q.text}
                        {q.level ? <span className="muted"> ({q.level})</span> : null}
                      </th>
                      <td>{q.type === "must" ? "Must" : "Nice"}</td>
                      <td>
                        <span className={`chip ${m?.status ?? "missing"}`}>{m?.status ?? "missing"}</span>
                      </td>
                      <td>
                        {m?.quote && m.status !== "missing" ? (
                          <>
                            &ldquo;{m.quote}&rdquo; <span className="muted">(line {m.cv_lines.join(", ")})</span>
                            <div className="muted small">{m.note}</div>
                          </>
                        ) : (
                          <span className={m?.downgraded ? "" : "muted"} style={m?.downgraded ? { color: "var(--warn-ink)" } : undefined}>
                            {m?.note || "Nothing found."}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <Drafts job={job} busy={busy === "draft"} disabled={!!busy} onDraft={(language) => run("draft", () => callApi("/api/draft", { jobId: job.id, language }))} />

          <details className="card">
            <summary style={{ cursor: "pointer", fontWeight: 500 }}>Original job ad</summary>
            <div className="letter small">{job.ad}</div>
          </details>
        </div>
      </div>
    </>
  );
}

function MyVerdict({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const [verdict, setVerdict] = useState<VerdictValue | null>(job.my_verdict);
  const [reason, setReason] = useState(job.my_reason ?? "");
  const [msg, setMsg] = useState("");

  async function save(patch: Partial<Job>) {
    setMsg("Saving…");
    try {
      onChange(await updateJob(job.id, patch));
      setMsg("Saved.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  return (
    <div className="card">
      <b>Your verdict</b>
      <div className="muted small">Decide before reading too much of the agent&apos;s view. This becomes your test set.</div>
      <div className="btns" role="radiogroup" aria-label="Your verdict">
        {VERDICTS.map((v) => (
          <button
            key={v}
            role="radio"
            aria-checked={verdict === v}
            className={`btn${verdict === v ? " primary" : ""}`}
            style={{ textTransform: "capitalize" }}
            onClick={() => setVerdict(v)}
          >
            {v}
          </button>
        ))}
      </div>
      <label>
        Why, in one line
        <input id={`reason-${job.id}`} type="text" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label>
        Status
        <select value={job.status} onChange={(e) => save({ status: e.target.value as Job["status"] })}>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <div className="btns" style={{ alignItems: "center" }}>
        <button className="btn primary" disabled={!verdict} onClick={() => save({ my_verdict: verdict, my_reason: reason || null })}>
          Save verdict
        </button>
        <span className="muted small">{msg}</span>
      </div>
    </div>
  );
}

function Drafts({ job, busy, disabled, onDraft }: { job: Job; busy: boolean; disabled: boolean; onDraft: (language: string) => void }) {
  const [language, setLanguage] = useState(job.draft_result?.language ?? "English");
  const [copied, setCopied] = useState("");
  const d = job.draft_result;

  async function copy(label: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(""), 1500);
    } catch {
      setCopied("Copy failed");
    }
  }

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <h2>Application drafts</h2>
        <div className="btns" style={{ alignItems: "flex-end" }}>
          <label style={{ minWidth: 140 }}>
            Letter language
            <select value={language} onChange={(e) => setLanguage(e.target.value)}>
              {["English", "German", "French", "Italian"].map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <button className="btn primary" disabled={disabled} onClick={() => onDraft(language)}>
            {busy ? "Writing…" : d ? "Write again" : "Draft application"}
          </button>
        </div>
      </div>

      {!d && <p className="muted" style={{ margin: 0 }}>Writes CV bullets and a cover letter from the evidence above, then a second pass checks them against your CV.</p>}

      {d && (
        <>
          {d.factcheck.unsupported.length > 0 || d.bad_line_refs > 0 ? (
            <div className="panel-warn">
              <b>Check before you send</b>
              <ul className="tight small">
                {d.factcheck.unsupported.map((u, i) => (
                  <li key={i}>
                    &ldquo;{u.claim}&rdquo;: {u.reason}
                  </li>
                ))}
                {d.bad_line_refs > 0 && <li>{d.bad_line_refs} bullet reference(s) point to CV lines that don&apos;t exist.</li>}
              </ul>
            </div>
          ) : (
            <div className="small" style={{ color: "var(--accent-ink)" }}>
              Fact check found no claims that your CV doesn&apos;t support.
            </div>
          )}

          <b>CV bullets</b>
          <ul className="tight">
            {d.draft.bullets.map((b, i) => (
              <li key={i}>
                {b.text}
                <div className="muted small">
                  From line {b.cv_lines.join(", ") || "?"} · for &ldquo;{b.targets}&rdquo;
                </div>
              </li>
            ))}
          </ul>
          <div className="btns">
            <button className="btn" onClick={() => copy("Bullets copied", d.draft.bullets.map((b) => `• ${b.text}`).join("\n"))}>
              Copy bullets
            </button>
          </div>

          <b>Cover letter ({d.language})</b>
          <div className="letter">{d.draft.letter}</div>
          <div className="btns" style={{ alignItems: "center" }}>
            <button className="btn" onClick={() => copy("Letter copied", d.draft.letter)}>
              Copy letter
            </button>
            <span className="muted small">
              {copied} · {d.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s`).join(" · ")}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
