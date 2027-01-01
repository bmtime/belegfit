/**
 * A quick, free estimate of which CV fits a job best: how many of the job's
 * requirements each CV mentions, by keywords. No AI, so it can run on every job
 * in the list. It is only a hint; "Compare my CVs" on the job does the real check.
 */
import { normalize } from "./grounding";
import type { Requirement } from "./schemas";

const STOP = new Set(
  "and or the a an of to in for with on at by as is are be you your we our will from this that have has experience experienced years year strong good very knowledge ability skills skill working work plus ideally preferred required etc team teams using use based level".split(
    " ",
  ),
);

const words = (s: string) =>
  normalize(s)
    .split(" ")
    .filter((w) => w.length >= 3 && !STOP.has(w));

/** 0..1: must-haves count double. A requirement counts as covered when half its words are in the CV. */
export function quickFit(reqs: Requirement[], cvText: string): { score: number; covered: number; total: number } {
  const cv = words(cvText);
  const have = new Set(cv);
  const stems = new Set(cv.filter((w) => w.length >= 6).map((w) => w.slice(0, 6)));
  const hit = (w: string) => have.has(w) || (w.length >= 6 && stems.has(w.slice(0, 6)));
  let got = 0;
  let max = 0;
  let covered = 0;
  for (const r of reqs) {
    const ws = [...new Set(words(r.text))];
    if (!ws.length) continue;
    const weight = r.type === "must" ? 2 : r.type === "duty" ? 0.5 : 1;
    const frac = ws.filter(hit).length / ws.length;
    max += weight;
    got += weight * Math.min(1, frac * 2) * 0.5 + (frac >= 0.5 ? weight * 0.5 : 0);
    if (frac >= 0.5) covered++;
  }
  return { score: max ? got / max : 0, covered, total: reqs.length };
}

export type CvLite = { id: string; name: string; text: string };
export type FitSuggestion = { cv: CvLite; covered: number; total: number; usedCovered: number | null };

/** The CV worth trying instead, if one looks clearly closer than the one used. */
export function suggestCv(reqs: Requirement[], cvs: CvLite[], usedId: string | null | undefined): FitSuggestion | null {
  if (!reqs.length || !cvs.length) return null;
  const scored = cvs.map((cv) => ({ cv, ...quickFit(reqs, cv.text) })).sort((a, b) => b.score - a.score);
  // A deleted CV is not matched by name: a new CV with the same name may hold different text.
  const used = usedId ? scored.find((s) => s.cv.id === usedId) : undefined;
  const best = scored[0];
  // The CV it was checked with still exists and is at least as good: nothing to suggest.
  if (used && (used.cv.id === best.cv.id || best.score - used.score < 0.08)) return null;
  return { cv: best.cv, covered: best.covered, total: best.total, usedCovered: used ? used.covered : null };
}

const NOT_A_BASE = /linkedin|tailored/i;

/**
 * The CV a tailored CV should start from: the best in "Compare my CVs" if you ran it,
 * else the closest by the quick estimate. LinkedIn and earlier tailored CVs only if nothing else.
 */
export function pickBaseCv(
  reqs: Requirement[],
  cvs: CvLite[],
  compare?: { results: { cv_id: string; verdict: "apply" | "stretch" | "skip"; counts: { matched: number; partial: number } }[] } | null,
  coverage?: { decision: { cv_id: string | null } } | null,
): { cv: CvLite; why: string } | null {
  const pool = cvs.filter((c) => !NOT_A_BASE.test(c.name));
  const candidates = pool.length ? pool : cvs;
  if (!candidates.length) return null;
  const decided = coverage?.decision.cv_id ? candidates.find((c) => c.id === coverage.decision.cv_id) : undefined;
  if (decided) return { cv: decided, why: "closest of your CVs, from the fit check" };
  const rank = { apply: 0, stretch: 1, skip: 2 } as const;
  const compared = (compare?.results ?? [])
    .filter((r) => candidates.some((c) => c.id === r.cv_id))
    .sort((a, b) => rank[a.verdict] - rank[b.verdict] || b.counts.matched - a.counts.matched || b.counts.partial - a.counts.partial)[0];
  if (compared) return { cv: candidates.find((c) => c.id === compared.cv_id)!, why: "best in Compare my CVs" };
  const best = [...candidates].sort((a, b) => quickFit(reqs, b.text).score - quickFit(reqs, a.text).score)[0];
  return { cv: best, why: "closest to this job's requirements" };
}

export type RecheckPlan = { jobId: string; cv: CvLite; reasons: string[]; pick: boolean };
type PlanJob = {
  id: string;
  status: string;
  cv_id?: string | null;
  cv_compare?: Parameters<typeof pickBaseCv>[2];
  check_result: { extract: { requirements: Requirement[] }; trace: { step: string }[]; master_hints?: unknown; prompt_version?: string; coverage?: unknown } | null;
};

/**
 * Which jobs are worth re-checking, and with which CV. A job is ticked when its report used a CV
 * that's gone, was made without the Career Master, or a clearly closer CV exists. Closed jobs
 * (rejected, skipped) are listed but not ticked.
 */
export function planRechecks(jobs: PlanJob[], cvs: CvLite[], hasMaster: boolean, version?: string): RecheckPlan[] {
  const out: RecheckPlan[] = [];
  for (const j of jobs) {
    const reqs = j.check_result?.extract.requirements ?? [];
    if (!j.check_result || !reqs.length) continue;
    const best = pickBaseCv(reqs, cvs, j.cv_compare);
    if (!best) continue;
    const used = cvs.find((c) => c.id === j.cv_id);
    const reasons: string[] = [];
    if (!used) reasons.push("its CV was deleted");
    if (hasMaster && !j.check_result.coverage && !j.check_result.trace.some((t) => t.step === "career master") && !j.check_result.master_hints) reasons.push("made without your Career Master");
    if (version && j.check_result.prompt_version && j.check_result.prompt_version !== version) reasons.push("made with an older fit check");
    if (!j.check_result.coverage && used && best.cv.id !== used.id && quickFit(reqs, best.cv.text).score - quickFit(reqs, used.text).score >= 0.08) reasons.push(`${best.cv.name} looks closer`);
    // Keep the CV it used when that's still fine; only the Master or a deleted CV is the reason.
    const cv = used && !reasons.some((r) => r.endsWith("looks closer")) ? used : best.cv;
    out.push({ jobId: j.id, cv, reasons, pick: reasons.length > 0 && !["rejected", "skipped"].includes(j.status) });
  }
  return out;
}
