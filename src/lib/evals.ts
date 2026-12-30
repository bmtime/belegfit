import type { VerdictValue } from "./schemas";
import type { Job } from "./types";

export type GoldenLine = {
  id: string;
  title: string | null;
  ad: string;
  my_verdict: VerdictValue;
  my_reason: string | null;
};

export function toGoldenLine(j: Job): GoldenLine {
  return { id: j.id, title: j.title, ad: j.ad, my_verdict: j.my_verdict as VerdictValue, my_reason: j.my_reason };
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
