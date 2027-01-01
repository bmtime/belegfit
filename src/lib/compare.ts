import type { Run } from "./types";

/** The latest check run per job for one model and fit-check version (the job's own check or a comparison). */
export function latestRuns(runs: Run[], model: string, version: string): Map<string, Run> {
  const out = new Map<string, Run>();
  for (const r of runs) {
    if (r.kind !== "check" || r.model !== model || r.prompt_version !== version) continue;
    const had = out.get(r.job_id);
    if (!had || had.created_at < r.created_at) out.set(r.job_id, r);
  }
  return out;
}

export type ModelSummary = {
  model: string;
  runs: number;
  medianSec: number;
  avgIn: number;
  avgOut: number;
  /** Average cost per job, if a price is known. */
  avgCost: number | null;
  rejected: number;
  judged: number;
  agree: number;
  decisions: Record<string, number>;
};

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function summarizeModel(
  model: string,
  byJob: Map<string, Run>,
  mine: Map<string, string>,
  price?: { input: number; output: number } | null,
): ModelSummary {
  const rs = [...byJob.values()];
  const withUsage = rs.filter((r) => r.usage && r.usage.input + r.usage.output > 0);
  const avg = (f: (r: Run) => number) => (withUsage.length ? withUsage.reduce((s, r) => s + f(r), 0) / withUsage.length : 0);
  const avgIn = avg((r) => r.usage!.input);
  const avgOut = avg((r) => r.usage!.output);
  const judged = rs.filter((r) => mine.has(r.job_id) && r.agent_verdict);
  const decisions: Record<string, number> = {};
  for (const r of rs) if (r.decision) decisions[r.decision] = (decisions[r.decision] ?? 0) + 1;
  return {
    model,
    runs: rs.length,
    medianSec: median(rs.map((r) => (r.total_ms ?? 0) / 1000).filter((x) => x > 0)),
    avgIn,
    avgOut,
    avgCost: price && withUsage.length ? (avgIn * price.input + avgOut * price.output) / 1e6 : null,
    rejected: rs.reduce((s, r) => s + Number(r.rejected ?? 0), 0),
    judged: judged.length,
    agree: judged.filter((r) => r.agent_verdict === mine.get(r.job_id)).length,
    decisions,
  };
}

/** Jobs where every model ran, and how many of them got the same verdict and the same decision. */
export function agreement(models: Map<string, Run>[]): { both: number; sameVerdict: number; sameDecision: number } {
  if (models.length < 2) return { both: 0, sameVerdict: 0, sameDecision: 0 };
  const ids = [...models[0].keys()].filter((id) => models.every((m) => m.has(id)));
  const same = (f: (r: Run) => unknown) => ids.filter((id) => new Set(models.map((m) => f(m.get(id)!))).size === 1).length;
  return { both: ids.length, sameVerdict: same((r) => r.agent_verdict), sameDecision: same((r) => r.decision) };
}
