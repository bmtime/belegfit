"use client";
import { useState } from "react";
import type { VerdictValue } from "@/lib/schemas";
import { MIGRATION_HINT } from "@/lib/runs";
import { STATUSES, type Job, type Run } from "@/lib/types";
import { addDays, callApi, deleteJob, fmtDate, today, totalMs, updateJob } from "./api";

const VERDICTS: VerdictValue[] = ["apply", "stretch", "skip"];

export function JobView({ job, runs, onChange, onDeleted }: { job: Job; runs: Run[]; onChange: (j: Job) => void; onDeleted: () => void }) {
  const r = job.check_result;
  const [busy, setBusy] = useState<"" | "rerun" | "draft" | "interview" | "compare">("");
  const [error, setError] = useState("");

  async function run(kind: "rerun" | "draft" | "interview" | "compare", fn: () => Promise<{ job: Job }>) {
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
            Checked {fmtDate(job.created_at)}
            {job.cv_name ? <> against <b>{job.cv_name}</b></> : null} · {job.model} · prompts {job.prompt_version}
          </div>
          <h1>{r.extract.title || "Untitled role"}</h1>
          <div className="muted">{[r.extract.company, r.extract.location, r.extract.seniority].filter(Boolean).join(" · ")}</div>
          <AdLink job={job} onChange={onChange} />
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
            <table className="t stack">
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
                      <td data-l="Type">{q.type === "must" ? "Must" : "Nice"}</td>
                      <td data-l="Status">
                        <span className={`chip ${m?.status ?? "missing"}`}>{m?.status ?? "missing"}</span>
                      </td>
                      <td data-l="Evidence" className="evidence">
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

          {"cv_compare" in job && (
            <CompareCvs
              job={job}
              busy={busy === "compare"}
              disabled={!!busy}
              onCompare={() => run("compare", () => callApi("/api/compare-cvs", { jobId: job.id }))}
              onUse={(cvId) => run("rerun", () => callApi("/api/check", { ad: job.ad, url: job.url ?? undefined, jobId: job.id, cvId }))}
            />
          )}

          <Drafts job={job} busy={busy === "draft"} disabled={!!busy} onDraft={(language) => run("draft", () => callApi("/api/draft", { jobId: job.id, language }))} />

          <InterviewPrep job={job} busy={busy === "interview"} disabled={!!busy} onRun={() => run("interview", () => callApi("/api/interview", { jobId: job.id }))} />

          <History runs={runs} />

          <details className="card">
            <summary style={{ cursor: "pointer", fontWeight: 500 }}>Original job ad</summary>
            <div className="letter small">{job.ad}</div>
          </details>
        </div>
      </div>
    </>
  );
}

function AdLink({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const [editing, setEditing] = useState(!job.url);
  const [value, setValue] = useState(job.url ?? "");
  const [msg, setMsg] = useState("");
  const safe = job.url && /^https?:\/\//i.test(job.url) ? job.url : null;

  async function save() {
    const v = value.trim();
    if (v && !/^https?:\/\/[^\s]+\.[^\s]+/i.test(v)) return setMsg("Paste a full link starting with https://");
    try {
      onChange(await updateJob(job.id, { url: v || null }));
      setEditing(!v);
      setMsg("");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  if (!editing && safe) {
    return (
      <div className="btns" style={{ alignItems: "center", marginTop: 8 }}>
        <a className="btn primary" href={safe} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", textDecoration: "none" }}>
          Open ad to apply ↗
        </a>
        <button className="btn" onClick={() => setEditing(true)}>
          Change link
        </button>
        <span className="muted small" style={{ overflowWrap: "anywhere" }}>{new URL(safe).hostname}</span>
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8, maxWidth: 640 }}>
      {!job.url && <div className="small" style={{ color: "var(--warn-ink)" }}>No link saved for this ad. Add it so you can find it again to apply.</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <input type="url" value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://… link to the job ad" style={{ flex: 1 }} aria-label="Link to the job ad" />
        <button className="btn primary" style={{ flex: "none" }} onClick={save}>
          Save link
        </button>
        {job.url && (
          <button className="btn" style={{ flex: "none" }} onClick={() => { setValue(job.url ?? ""); setEditing(false); setMsg(""); }}>
            Cancel
          </button>
        )}
      </div>
      {msg && <div className="small" style={{ color: "var(--warn-ink)" }}>{msg}</div>}
    </div>
  );
}

function MyVerdict({ job, onChange }: { job: Job; onChange: (j: Job) => void }) {
  const [verdict, setVerdict] = useState<VerdictValue | null>(job.my_verdict);
  const [reason, setReason] = useState(job.my_reason ?? "");
  const [msg, setMsg] = useState("");
  const migrated = "applied_at" in job;

  async function save(patch: Partial<Job>) {
    setMsg("Saving…");
    try {
      onChange(await updateJob(job.id, patch));
      setMsg("Saved.");
    } catch (e) {
      setMsg((e as Error).message);
    }
  }

  function setStatus(status: Job["status"]) {
    const patch: Partial<Job> = { status };
    // Moving to "applied" starts the follow-up clock, unless dates are set already.
    if (migrated && status === "applied") {
      const applied = job.applied_at ?? today();
      patch.applied_at = applied;
      patch.follow_up_at = job.follow_up_at ?? addDays(applied, 7);
    }
    if (migrated && (status === "rejected" || status === "offer" || status === "skipped")) patch.follow_up_at = null;
    save(patch);
  }

  return (
    <div className="card">
      <b>Your verdict</b>
      <div className="muted small">Decide before reading too much of the agent&apos;s view. This becomes your test set.</div>
      <div className="btns seg" role="radiogroup" aria-label="Your verdict">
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
      <div className="btns" style={{ alignItems: "center" }}>
        <button className="btn primary" disabled={!verdict} onClick={() => save({ my_verdict: verdict, my_reason: reason || null })}>
          Save verdict
        </button>
      </div>

      <div style={{ borderTop: "1px solid var(--line2)", paddingTop: 12, display: "flex", flexDirection: "column", gap: 12 }}>
        <b>Tracking</b>
        <label>
          Status
          <select value={job.status} onChange={(e) => setStatus(e.target.value as Job["status"])}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {migrated ? (
          <>
            <div className="row" style={{ gap: 12 }}>
              <label style={{ flex: "1 1 140px" }}>
                Applied on
                <input type="date" value={job.applied_at ?? ""} onChange={(e) => save({ applied_at: e.target.value || null })} />
              </label>
              <label style={{ flex: "1 1 140px" }}>
                Follow up on
                <input type="date" value={job.follow_up_at ?? ""} onChange={(e) => save({ follow_up_at: e.target.value || null })} />
              </label>
            </div>
            <Notes job={job} onSave={(notes) => save({ notes })} />
          </>
        ) : (
          <div className="muted small">{MIGRATION_HINT}</div>
        )}
      </div>
      {msg && <span className="muted small">{msg}</span>}
    </div>
  );
}

function Notes({ job, onSave }: { job: Job; onSave: (notes: string | null) => void }) {
  const [notes, setNotes] = useState(job.notes ?? "");
  return (
    <label>
      Notes
      <textarea
        id={`notes-${job.id}`}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        onBlur={() => notes !== (job.notes ?? "") && onSave(notes || null)}
        style={{ minHeight: 90 }}
        placeholder="Recruiter name, salary range, who referred you…"
      />
    </label>
  );
}

function InterviewPrep({ job, busy, disabled, onRun }: { job: Job; busy: boolean; disabled: boolean; onRun: () => void }) {
  const r = job.interview_result;
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2>Interview prep</h2>
        <button className="btn primary" disabled={disabled} onClick={onRun}>
          {busy ? "Preparing…" : r ? "Prepare again" : "Prepare for interview"}
        </button>
      </div>
      {!r && <p className="muted" style={{ margin: 0 }}>Likely questions for this role, answers built from your CV, the gaps they&apos;ll probe, and questions to ask them.</p>}
      {r && (
        <>
          {r.bad_line_refs > 0 && (
            <div className="panel-warn small">{r.bad_line_refs} answer reference(s) point to CV lines that don&apos;t exist. Treat those answers with care.</div>
          )}
          <b>Likely questions</b>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {r.interview.questions.map((q, i) => (
              <div key={i} style={{ border: "1px solid var(--line2)", borderRadius: 10 }}>
                <button
                  onClick={() => setOpen(open === i ? null : i)}
                  aria-expanded={open === i}
                  style={{ all: "unset", cursor: "pointer", display: "block", width: "100%", boxSizing: "border-box", padding: "12px 14px", fontWeight: 600 }}
                >
                  {q.question}
                </button>
                {open === i && (
                  <div style={{ padding: "0 14px 12px", display: "flex", flexDirection: "column", gap: 6 }}>
                    <div className="muted small">{q.why}</div>
                    <ul className="tight">{q.answer_outline.map((a, j) => <li key={j}>{a}</li>)}</ul>
                    <div className="muted small">{q.cv_lines.length ? `From CV line ${q.cv_lines.join(", ")}` : "No direct CV evidence"}</div>
                  </div>
                )}
              </div>
            ))}
          </div>
          {r.interview.weak_spots.length > 0 && (
            <div className="panel-warn">
              <b>They will probe</b>
              <ul className="tight small">
                {r.interview.weak_spots.map((w, i) => (
                  <li key={i}>
                    <b>{w.topic}:</b> {w.how_to_answer}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <b>Ask them</b>
          <ul className="tight">{r.interview.ask_them.map((a, i) => <li key={i}>{a}</li>)}</ul>
          <div className="muted small">{r.trace.map((t) => `${t.step} ${(t.ms / 1000).toFixed(1)} s · ${t.model}`).join(" · ")}</div>
        </>
      )}
    </div>
  );
}

function CompareCvs({ job, busy, disabled, onCompare, onUse }: { job: Job; busy: boolean; disabled: boolean; onCompare: () => void; onUse: (cvId: string) => void }) {
  const c = job.cv_compare;
  const rank = { apply: 0, stretch: 1, skip: 2 } as const;
  const results = c ? [...c.results].sort((a, b) => rank[a.verdict] - rank[b.verdict] || b.counts.matched - a.counts.matched) : [];
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 12 }}>
        <h2>Which CV fits best?</h2>
        <button className="btn" disabled={disabled} onClick={onCompare}>
          {busy ? "Comparing… up to a minute" : c ? "Compare again" : "Compare my CVs"}
        </button>
      </div>
      {!c && <p className="muted" style={{ margin: 0 }}>Checks this job against each of your CVs, on the same requirements. Two AI calls per CV.</p>}
      {c && (
        <>
          <div className="scroll">
            <table className="t stack">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "24%" }}>CV</th>
                  <th scope="col" style={{ width: "12%" }}>Verdict</th>
                  <th scope="col" style={{ width: "16%" }}>Matched · partial · missing</th>
                  <th scope="col" style={{ width: "32%" }}>Must-haves missing</th>
                  <th scope="col" style={{ width: "16%" }}><span className="muted">Action</span></th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.cv_id}>
                    <th scope="row">
                      {r.cv_name}
                      {r.cv_id === job.cv_id && <div className="muted small">used for this report</div>}
                    </th>
                    <td data-l="Verdict"><span className={`chip ${r.verdict}`}>{r.verdict}</span></td>
                    <td data-l="Counts">{r.counts.matched} · {r.counts.partial} · {r.counts.missing}</td>
                    <td data-l="Missing">{r.must_missing.length ? r.must_missing.join("; ") : <span className="muted">none</span>}</td>
                    <td data-l="">
                      {r.cv_id !== job.cv_id && (
                        <button className="btn" disabled={disabled} onClick={() => onUse(r.cv_id)}>
                          Use this CV
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {c.error && <div className="panel-warn small">{c.error}</div>}
          <div className="muted small">
            {new Date(c.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })} · {c.model}. &ldquo;Use this CV&rdquo; re-runs the full report with it, so drafts and interview prep use it too.
          </div>
        </>
      )}
    </div>
  );
}

function History({ runs }: { runs: Run[] }) {
  if (runs.length === 0) return null;
  return (
    <details className="card">
      <summary style={{ cursor: "pointer", fontWeight: 500 }}>Run history ({runs.length})</summary>
      <div className="scroll">
        <table className="t stack">
          <thead>
            <tr>
              <th scope="col" style={{ width: "26%" }}>When</th>
              <th scope="col" style={{ width: "16%" }}>Step</th>
              <th scope="col" style={{ width: "34%" }}>Model · prompts</th>
              <th scope="col" style={{ width: "12%" }}>Verdict</th>
              <th scope="col" style={{ width: "12%" }}>Time</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <td data-l="When">{new Date(r.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
                <td data-l="Step">{r.kind}</td>
                <td data-l="Model">{r.model} · {r.prompt_version}</td>
                <td data-l="Verdict">{r.agent_verdict ? <span className={`chip ${r.agent_verdict}`}>{r.agent_verdict}</span> : "—"}</td>
                <td data-l="Time">{r.total_ms ? `${(r.total_ms / 1000).toFixed(1)} s` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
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
