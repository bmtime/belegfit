"use client";
import { summarize, toGoldenLine } from "@/lib/evals";
import type { Job } from "@/lib/types";

export function EvalsView({ jobs, onOpen }: { jobs: Job[]; onOpen: (id: string) => void }) {
  const s = summarize(jobs);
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
        <Kpi label="Made-up evidence caught" value={`${s.downgraded}`} sub={`of ${s.claims} claimed matches`} />
        <Kpi label="Median check time" value={s.medianSec ? `${s.medianSec.toFixed(1)} s` : "—"} sub={`${jobs.length} checks`} />
      </div>

      {s.byModel.length > 0 && (
        <div className="main" style={{ flex: "none" }}>
          <h2>By model and prompt version</h2>
          <div className="scroll">
            <table className="t">
              <thead>
                <tr>
                  <th scope="col" style={{ width: "40%" }}>Model · prompts</th>
                  <th scope="col" style={{ width: "20%" }}>Agreement</th>
                  <th scope="col" style={{ width: "20%" }}>Evidence rejected</th>
                  <th scope="col" style={{ width: "20%" }}>Median time</th>
                </tr>
              </thead>
              <tbody>
                {s.byModel.map((m) => (
                  <tr key={m.key}>
                    <th scope="row">{m.key}</th>
                    <td>{m.judged ? `${m.agree} / ${m.judged}` : "—"}</td>
                    <td>
                      {m.downgraded} of {m.claims}
                    </td>
                    <td>{m.medianSec.toFixed(1)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small" style={{ margin: 0 }}>
            Re-running a job replaces its result, so to compare models fairly use the eval script in the repo.
          </p>
        </div>
      )}

      <div className="main" style={{ flex: "none" }}>
        <h2>Where the agent disagreed with you</h2>
        {disagreements.length === 0 ? (
          <div className="card muted">No disagreements yet.</div>
        ) : (
          <div className="scroll">
            <table className="t">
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
                    <td>
                      <span className={`chip ${j.my_verdict}`}>{j.my_verdict}</span>
                    </td>
                    <td>
                      <span className={`chip ${j.agent_verdict}`}>{j.agent_verdict}</span>
                    </td>
                    <td>{j.my_reason || <span className="muted">—</span>}</td>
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
