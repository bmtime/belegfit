"use client";
import { byModelFromRuns, rowAccuracy, summarize, toGoldenLine } from "@/lib/evals";
import { MIGRATION_HINT } from "@/lib/runs";
import { ModelCompare } from "./ModelCompare";
import { PageHeader, Section, Stat } from "./ui";
import { useEffect, useState } from "react";
import { kTokens, usageBy } from "@/lib/usage";
import { loadModels, type ModelChoice } from "./api";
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
      <PageHeader
        title="Evals"
        sub={
          <>
            How good is the agent? Based on the {s.judged} job{s.judged === 1 ? "" : "s"} where you saved your own verdict; aim for 20 before trusting these
            numbers. <a href="?tab=how#evals">How Evals work</a>
          </>
        }
        actions={
          <button className="btn" onClick={exportGolden} disabled={judged.length === 0} title="Your judged jobs as golden.jsonl, for npm run eval">
            Export test set
          </button>
        }
      />

      <div className="kpis">
        <Stat label="Agrees with your verdict" value={s.judged ? `${s.agree} / ${s.judged}` : "—"} sub={s.judged ? `${Math.round((s.agree / s.judged) * 100)}%` : "save some verdicts first"} />
        <Stat label="Simple rule agrees" value={s.judged ? `${s.ruleAgree} / ${s.judged}` : "—"} sub="the model should beat this" />
        <Stat
          label="Requirement matching right"
          value={rows.rated ? `${rows.agree} / ${rows.rated}` : "—"}
          sub={rows.rated ? "rows where you gave a status" : "rate rows with a note on a report"}
        />
        <Stat label="Made-up evidence caught" value={`${s.downgraded}`} sub={`of ${s.claims} claimed matches`} />
        <Stat label="Median check time" value={s.medianSec ? `${s.medianSec.toFixed(1)} s` : "—"} sub={`${jobs.length} checks`} />
      </div>

      {migrated && <ModelCompare jobs={jobs} runs={runs} onRefresh={onRefresh} onOpen={onOpen} />}

      <Section title="By model and prompt version">
        {!migrated ? (
          <span className="muted small">{MIGRATION_HINT}</span>
        ) : models.length === 0 ? (
          <span className="muted">No runs saved yet. Every check from now on is kept here, re-runs included.</span>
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
      </Section>

      {migrated && <Usage runs={runs} />}

      {rows.wrong.length > 0 && (
        <Section title="Requirements the agent rated differently from you" sub="The best cases to improve the matching prompt with: each one is a labelled example.">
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
        </Section>
      )}

      <Section title="Where the agent disagreed with you">
        {disagreements.length === 0 ? (
          <span className="muted">No disagreements yet.</span>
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
      </Section>
    </>
  );
}

/** Tokens and cost of the last 14 days, per model and per day. */
function Usage({ runs }: { runs: Run[] }) {
  const [models, setModels] = useState<ModelChoice[]>([]);
  useEffect(() => {
    loadModels().then(setModels);
  }, []);
  const priceOf = (m: string) => models.find((x) => x.id === m)?.price ?? null;
  const byModel = usageBy(runs, "model", priceOf);
  const byDay = usageBy(runs, "day", priceOf);
  if (!byDay.length)
    return (
      <Section title="Usage, last 14 days">
        <span className="muted">No token counts yet. Every fit check records them from now on.</span>
      </Section>
    );
  const max = Math.max(...byDay.map((d) => d.input + d.output));
  const money = (c: number | null) => (c === null ? "—" : c < 0.01 ? "< 0.01" : c.toFixed(2));
  const anyPrice = byModel.some((m) => m.cost !== null);
  return (
    <Section
      title="Usage, last 14 days"
      sub={anyPrice ? "Cost uses the prices in MODEL_PRICES (per million tokens, in your billing currency)." : "Set MODEL_PRICES in Vercel (deployment=input/output price per million tokens) to see cost as well."}
    >
      <div className="scroll">
        <table className="t stack">
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col">Checks</th>
              <th scope="col">Tokens in / out</th>
              <th scope="col">Per check</th>
              <th scope="col">Cost</th>
            </tr>
          </thead>
          <tbody>
            {byModel.map((m) => (
              <tr key={m.key}>
                <th scope="row">{models.find((x) => x.id === m.key)?.label ?? m.key}</th>
                <td data-l="Checks">{m.runs}</td>
                <td data-l="Tokens">
                  {kTokens(m.input)} / {kTokens(m.output)}
                </td>
                <td data-l="Per check">{kTokens(Math.round((m.input + m.output) / m.runs))}</td>
                <td data-l="Cost">{money(m.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="usage-days" aria-label="Tokens per day">
        {byDay.map((d) => (
          <li key={d.key}>
            <span className="muted small">{new Date(d.key + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>
            <span className="usage-bar" style={{ width: `${Math.max(2, ((d.input + d.output) / max) * 100)}%` }} />
            <span className="small">
              {kTokens(d.input + d.output)} · {d.runs} check{d.runs === 1 ? "" : "s"}
              {d.cost !== null ? ` · ${money(d.cost)}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
