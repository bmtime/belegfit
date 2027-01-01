"use client";
import { byModelFromRuns, rowAccuracy, summarize, toGoldenLine } from "@/lib/evals";
import { MIGRATION_HINT } from "@/lib/runs";
import { ModelCompare } from "./ModelCompare";
import type { Job, Run } from "@/lib/types";

export function EvalsView({ jobs, runs, migrated, onOpen, onRefresh }: { jobs: Job[]; runs: Run[]; migrated: boolean; onOpen: (id: string) => void; onRefresh: () => void }) {
  const s = summarize(jobs);
  const models = byModelFromRuns(jobs, runs);
  const rows = rowAccuracy(jobs);
  const judged = jobs.filter((j) => j.my_verdict && j.agent_verdict);
  const disagreements = judged.filter((j) => j.my_verdict !== j.agent_verdict);

  function exportGolden() {
    const body = judged.map((j) => JSON.stringify(toGoldenLine(j))).join("\n") + "\n";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([body], { type: "application/x-ndjson" }));
    a.download = "golden.jsonl";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end", gap: 12 }}>
        <div>
          <h1>How good is the agent?</h1>
          <a className="small" href="?tab=how#evals">How Evals and the checks work</a>
          <p className="muted" style={{ margin: "6px 0 0", maxWidth: 720 }}>
            Based on the {s.judged} jobs where you saved your own verdict. Aim for 20 before trusting these numbers.
          </p>
        </div>
        <button className="btn" onClick={exportGolden} disabled={judged.length === 0}>
          Export test set (golden.jsonl)
        </button>
      </div>

      <div className="kpis">
        <Kpi label="Agrees with your verdict" value={s.judged ? `${s.agree} / ${s.judged}` : "—"} sub={s.judged ? `${Math.round((s.agree / s.judged) * 100)}%` : "save some verdicts first"} />
        <Kpi label="Simple rule agrees" value={s.judged ? `${s.ruleAgree} / ${s.judged}` : "—"} sub="the model should beat this" />
        <Kpi
          label="Requirement matching right"
          value={rows.rated ? `${rows.agree} / ${rows.rated}` : "—"}
          sub={rows.rated ? "rows where you gave a status" : "rate rows with a note on a report"}
        />
        <Kpi label="Made-up evidence caught" value={`${s.downgraded}`} sub={`of ${s.claims} claimed matches`} />
        <Kpi label="Median check time" value={s.medianSec ? `${s.medianSec.toFixed(1)} s` : "—"} sub={`${jobs.length} checks`} />
      </div>

      {migrated && <ModelCompare jobs={jobs} runs={runs} onRefresh={onRefresh} onOpen={onOpen} />}

      <div className="main" style={{ flex: "none" }}>
        <h2>By model and prompt version</h2>
        {!migrated ? (
          <div className="card muted small">{MIGRATION_HINT}</div>
        ) : models.length === 0 ? (
          <div className="card muted">No runs saved yet. Every check from now on is kept here, re-runs included.</div>
        ) : (
          <>
            <div className="scroll">
              <table className="t stack">
                <thead>
                  <tr>
                    <th scope="col" style={{ width: "40%" }}>Model · prompts</th>
                    <th scope="col" style={{ width: "15%" }}>Checks</th>
                    <th scope="col" style={{ width: "25%" }}>Agrees with you</th>
                    <th scope="col" style={{ width: "20%" }}>Median time</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.key}>
                      <th scope="row">{m.key}</th>
                      <td data-l="Checks">{m.runs}</td>
                      <td data-l="Agrees">{m.judged ? `${m.agree} / ${m.judged} (${Math.round((m.agree / m.judged) * 100)}%)` : "—"}</td>
                      <td data-l="Median">{m.medianSec ? `${m.medianSec.toFixed(1)} s` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted small" style={{ margin: 0 }}>
              To compare a new model or prompt fairly, re-run the same jobs with it, or use <code>npm run eval</code> on your exported test set.
            </p>
          </>
        )}
      </div>

      {rows.wrong.length > 0 && (
        <div className="main" style={{ flex: "none" }}>
          <h2>Requirements the agent rated differently from you</h2>
          <div className="scroll">
            <table className="t stack">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "36%" }}>Requirement</th>
                  <th scope="col" style={{ width: "12%" }}>Agent</th>
                  <th scope="col" style={{ width: "12%" }}>You</th>
                  <th scope="col" style={{ width: "40%" }}>Your note</th>
                </tr>
              </thead>
              <tbody>
                {rows.wrong.map((w, i) => (
                  <tr key={i} className="click" onClick={() => onOpen(w.job.id)}>
                    <th scope="row">
                      {w.requirement}
                      <div className="muted small">{w.job.title || "Untitled role"}</div>
                    </th>
                    <td data-l="Agent"><span className={`chip ${w.agent}`}>{w.agent}</span></td>
                    <td data-l="You"><span className={`chip ${w.yours}`}>{w.yours}</span></td>
                    <td data-l="Note">{w.note || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ margin: 0 }}>These are the best cases to improve the matching prompt with: each one is a labelled example.</p>
        </div>
      )}

      <div className="main" style={{ flex: "none" }}>
        <h2>Where the agent disagreed with you</h2>
        {disagreements.length === 0 ? (
          <div className="card muted">No disagreements yet.</div>
        ) : (
          <div className="scroll">
            <table className="t stack">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "34%" }}>Job</th>
                  <th scope="col" style={{ width: "12%" }}>You</th>
                  <th scope="col" style={{ width: "12%" }}>Agent</th>
                  <th scope="col" style={{ width: "42%" }}>Your reason</th>
                </tr>
              </thead>
              <tbody>
                {disagreements.map((j) => (
                  <tr key={j.id} className="click" onClick={() => onOpen(j.id)}>
                    <th scope="row">{j.title || "Untitled role"}</th>
                    <td data-l="You">
                      <span className={`chip ${j.my_verdict}`}>{j.my_verdict}</span>
                    </td>
                    <td data-l="Agent">
                      <span className={`chip ${j.agent_verdict}`}>{j.agent_verdict}</span>
                    </td>
                    <td data-l="Your reason">{j.my_reason || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="card" style={{ gap: 4 }}>
      <div className="muted small">{label}</div>
      <div className="kpi">{value}</div>
      <div className="muted small">{sub}</div>
    </div>
  );
}
