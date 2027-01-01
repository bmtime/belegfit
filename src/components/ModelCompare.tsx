"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { agreement, latestRuns, summarizeModel } from "@/lib/compare";
import { PROMPT_VERSION } from "@/lib/prompts";
import type { Job, Run } from "@/lib/types";
import { callJson, loadModels, type ModelChoice } from "./api";
import { cancelTasks, enqueue, queueAvailable, track, useTasks } from "./tasks";

const NEXT: Record<string, string> = { send: "Send", adjust: "Adjust", tailor: "Tailor", no_tailor: "Don't tailor" };
const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : `${Math.round(n)}`);

/** Runs your jobs through two or more models on the same fit check, and compares them. */
export function ModelCompare({ jobs, runs, onRefresh, onOpen }: { jobs: Job[]; runs: Run[]; onRefresh: () => void; onOpen: (id: string) => void }) {
  const [models, setModels] = useState<ModelChoice[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState<{ done: number; total: number; failed: string[] } | null>(null);
  const stop = useRef(false);
  const [stopping, setStopping] = useState(false);
  useEffect(() => {
    loadModels().then((m) => {
      const real = m.filter((x) => x.id !== "mock");
      setModels(real);
      setPicked(real.slice(0, 2).map((x) => x.id));
    });
  }, []);

  const checked = jobs.filter((j) => j.check_result);
  const mine = useMemo(() => new Map(jobs.filter((j) => j.my_verdict).map((j) => [j.id, j.my_verdict as string])), [jobs]);
  const byModel = useMemo(() => new Map(picked.map((m) => [m, latestRuns(runs, m, PROMPT_VERSION)])), [picked, runs]);
  const missing = picked.flatMap((m) => checked.filter((j) => !byModel.get(m)?.has(j.id)).map((j) => ({ job: j, model: m })));
  const agree = agreement(picked.map((m) => byModel.get(m)!));
  const label = (id: string) => models.find((m) => m.id === id)?.label ?? id;

  const all = useTasks();
  const mine_ = all.filter((t) => t.kind === "compare-models" && (t.status === "queued" || t.status === "running"));

  async function runMissing() {
    const todo = [...missing];
    if (queueAvailable()) {
      // Into the server queue: it runs them one at a time, and you can leave the page.
      await enqueue(
        todo.map((t) => ({ kind: "compare-models" as const, label: "Model comparison", detail: `${t.job.title || "Untitled role"} · ${label(t.model)}`, payload: { jobId: t.job.id, model: t.model }, jobId: t.job.id })),
      );
      return;
    }
    stop.current = false;
    setStopping(false);
    const state = { done: 0, total: todo.length, failed: [] as string[] };
    setBusy({ ...state });
    // One at a time, so the models' rate limits aren't hit.
    for (const t of todo) {
      if (stop.current) break;
      try {
        await track("Model comparison", callJson("/api/compare-models", { jobId: t.job.id, model: t.model }), {
          detail: `${t.job.title || "Untitled role"} · ${label(t.model)}`,
          jobId: t.job.id,
          kind: "compare-models",
        });
      } catch (e) {
        state.failed.push(`${t.job.title || "Untitled role"} · ${label(t.model)}: ${(e as Error).message}`);
      }
      state.done++;
      setBusy({ ...state, failed: [...state.failed] });
      onRefresh();
    }
    setBusy({ ...state, done: state.total });
  }
  const queued = mine_.length;
  const running = queued > 0 || (!!busy && busy.done < busy.total && !stop.current);

  if (models.length < 2)
    return (
      <div className="card">
        <h2 style={{ margin: 0 }}>Compare models</h2>
        <p className="muted small" style={{ margin: 0 }}>
          Needs two or more models on this server. Add another Azure deployment to AZURE_DEPLOYMENTS in Vercel (comma-separated), or set up Gemini.
        </p>
      </div>
    );

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <h2 style={{ margin: 0 }}>Compare models</h2>
        <span className="muted small">Same jobs, same CVs and Master, fit check {PROMPT_VERSION}. Your jobs&apos; own reports aren&apos;t changed.</span>
      </div>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        {models.map((m) => (
          <label key={m.id} className="pill" style={{ flexDirection: "row", alignItems: "center", gap: 6, fontWeight: 500, textTransform: "none" }}>
            <input
              type="checkbox"
              checked={picked.includes(m.id)}
              disabled={running}
              onChange={(e) => setPicked(e.target.checked ? [...picked, m.id] : picked.filter((x) => x !== m.id))}
            />
            {m.label}
          </label>
        ))}
      </div>

      {picked.length >= 2 && (
        <>
          <div className="scroll">
            <table className="t compare">
              <thead>
                <tr>
                  <th scope="col">Job</th>
                  <th scope="col">You</th>
                  {picked.map((m) => (
                    <th key={m} scope="col">
                      {label(m)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {checked.map((j) => {
                  const rs = picked.map((m) => byModel.get(m)?.get(j.id));
                  const differ = rs.every(Boolean) && new Set(rs.map((r) => r!.agent_verdict)).size > 1;
                  return (
                    <tr key={j.id} className={differ ? "differ" : undefined}>
                      <th scope="row">
                        <button className="linkish" onClick={() => onOpen(j.id)} style={{ textAlign: "left" }}>
                          {j.title || "Untitled role"}
                        </button>
                        <div className="muted small">{j.company}</div>
                      </th>
                      <td>{j.my_verdict ? <span className={`chip ${j.my_verdict}`}>{j.my_verdict}</span> : <span className="muted small">not judged</span>}</td>
                      {rs.map((r, i) => (
                        <td key={picked[i]} className="small">
                          {r ? (
                            <>
                              <span className={`chip ${r.agent_verdict}`}>{r.agent_verdict}</span> {r.decision && <span className={`next n-${r.decision}`}>{NEXT[r.decision]}</span>}
                              <div className="muted">
                                {((r.total_ms ?? 0) / 1000).toFixed(0)} s{r.usage ? ` · ${k(r.usage.input + r.usage.output)} tokens` : ""}
                              </div>
                            </>
                          ) : (
                            <span className="muted">not run</span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {(() => {
                  const sums = picked.map((m) => summarizeModel(m, byModel.get(m)!, mine, models.find((x) => x.id === m)?.price));
                  const row = (name: string, f: (s: (typeof sums)[number]) => React.ReactNode) => (
                    <tr>
                      <th scope="row" colSpan={2}>
                        {name}
                      </th>
                      {sums.map((s) => (
                        <td key={s.model}>{f(s)}</td>
                      ))}
                    </tr>
                  );
                  return (
                    <>
                      {row("Agrees with your verdict", (s) => (s.judged ? `${s.agree} / ${s.judged}` : <span className="muted">judge some jobs</span>))}
                      {row("Median time per job", (s) => (s.runs ? `${s.medianSec.toFixed(0)} s` : "—"))}
                      {row("Tokens per job (in / out)", (s) => (s.avgIn ? `${k(s.avgIn)} / ${k(s.avgOut)}` : "—"))}
                      {row("Cost per job", (s) => (s.avgCost !== null ? s.avgCost.toFixed(4) : <span className="muted">set MODEL_PRICES</span>))}
                      {row("Quotes dropped by the check", (s) => `${s.rejected}`)}
                      {row("Next steps", (s) =>
                        Object.entries(s.decisions)
                          .map(([d, n]) => `${NEXT[d] ?? d} ${n}`)
                          .join(" · ") || "—",
                      )}
                    </>
                  );
                })()}
              </tfoot>
            </table>
          </div>
          <div className="row" style={{ gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {!running && (
              <button className="btn primary" disabled={!missing.length} onClick={runMissing}>
                {missing.length ? `Run the missing ${missing.length} check${missing.length === 1 ? "" : "s"}` : "All compared"}
              </button>
            )}
            {running && (
              <>
                <span className="muted small">{queued ? `${queued} waiting or running on the server` : `${busy!.done} of ${busy!.total} done`}</span>
                <button
                  className="btn"
                  disabled={stopping}
                  onClick={() => {
                    stop.current = true;
                    setStopping(true);
                    cancelTasks(mine_.filter((t) => t.status === "queued").map((t) => t.id)).finally(() => setStopping(false));
                  }}
                >
                  {stopping ? "Stopping after this one…" : "Stop after this one"}
                </button>
              </>
            )}
            {agree.both > 0 && (
              <span className="small">
                The models agree on the verdict for <b>{agree.sameVerdict} of {agree.both}</b> jobs, and on the next step for <b>{agree.sameDecision}</b>. Highlighted rows
                disagree: open them to see why.
              </span>
            )}
          </div>
          {busy && busy.failed.length > 0 && (
            <div className="panel-warn small">
              <b>Failed:</b>
              <ul className="tight">{busy.failed.map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          )}
          <p className="muted small" style={{ margin: 0 }}>
            Each missing check is a full fit check (3 AI calls, about half a minute). They run on the server one at a time: you can leave this page or close the tab. Agreement with you counts only jobs where you saved your own verdict.
          </p>
        </>
      )}
    </div>
  );
}
