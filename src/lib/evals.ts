import { reqKey } from "./grounding";
import type { VerdictValue } from "./schemas";
import type { Job, Run } from "./types";

export type GoldenLine = {
  id: string;
  title: string | null;
  ad: string;
  my_verdict: VerdictValue;
  my_reason: string | null;
  /** Your status per requirement, where you gave one. */
  my_rows?: { requirement: string; status: string; note: string }[];
};

export function toGoldenLine(j: Job): GoldenLine {
  const my_rows = Object.values(j.feedback?.rows ?? {})
    .filter((f) => f.status)
    .map((f) => ({ requirement: f.req_text, status: f.status as string, note: f.comment }));
  return { id: j.id, title: j.title, ad: j.ad, my_verdict: j.my_verdict as VerdictValue, my_reason: j.my_reason, ...(my_rows.length ? { my_rows } : {}) };
}

export function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

type Stats = { judged: number; agree: number; ruleAgree: number; downgraded: number; claims: number; medianSec: number };

function stats(jobs: Job[]): Stats {
  const judged = jobs.filter((j) => j.my_verdict && j.agent_verdict);
  let downgraded = 0;
  let claims = 0;
  for (const j of jobs) {
    for (const m of j.check_result?.matches ?? []) {
      if (m.downgraded) downgraded++;
      if (m.downgraded || m.status !== "missing") claims++;
    }
  }
  const secs = jobs
    .map((j) => (j.check_result?.trace ?? []).reduce((s, t) => s + t.ms, 0) / 1000)
    .filter((x) => x > 0);
  return {
    judged: judged.length,
    agree: judged.filter((j) => j.my_verdict === j.agent_verdict).length,
    ruleAgree: judged.filter((j) => j.my_verdict === j.rule_verdict).length,
    downgraded,
    claims,
    medianSec: median(secs),
  };
}

export function summarize(jobs: Job[]) {
  const groups = new Map<string, Job[]>();
  for (const j of jobs) {
    const key = `${j.model ?? "unknown"} · ${j.prompt_version ?? "?"}`;
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  return {
    ...stats(jobs),
    byModel: [...groups.entries()].map(([key, js]) => ({ key, ...stats(js) })),
  };
}

/**
 * Agreement per model and prompt version, over every check ever run
 * (not just the latest), against your verdict on that job.
 */
export function byModelFromRuns(jobs: Job[], runs: Run[]) {
  const mine = new Map(jobs.filter((j) => j.my_verdict).map((j) => [j.id, j.my_verdict]));
  const groups = new Map<string, Run[]>();
  for (const r of runs) {
    if (r.kind !== "check") continue;
    const key = `${r.model ?? "unknown"} · ${r.prompt_version ?? "?"}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([key, rs]) => {
      const judged = rs.filter((r) => mine.has(r.job_id) && r.agent_verdict);
      return {
        key,
        runs: rs.length,
        judged: judged.length,
        agree: judged.filter((r) => r.agent_verdict === mine.get(r.job_id)).length,
        medianSec: median(rs.map((r) => (r.total_ms ?? 0) / 1000).filter((x) => x > 0)),
      };
    })
    .sort((a, b) => b.runs - a.runs);
}

/** Requirement-level accuracy: rows where you said what the status should be. */
export function rowAccuracy(jobs: Job[]) {
  const wrong: { job: Job; requirement: string; agent: string; yours: string; note: string }[] = [];
  let rated = 0;
  for (const j of jobs) {
    const rows = j.feedback?.rows ?? {};
    const check = j.check_result;
    if (!check) continue;
    for (const q of check.extract.requirements) {
      const f = rows[reqKey(q.text)];
      if (!f?.status) continue;
      rated++;
      const agent = check.matches.find((m) => m.req_id === q.id)?.status ?? "missing";
      if (agent !== f.status) wrong.push({ job: j, requirement: q.text, agent, yours: f.status, note: f.comment });
    }
  }
  return { rated, agree: rated - wrong.length, wrong };
}
