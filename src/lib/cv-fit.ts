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
    const weight = r.type === "must" ? 2 : 1;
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
): { cv: CvLite; why: string } | null {
  const pool = cvs.filter((c) => !NOT_A_BASE.test(c.name));
  const candidates = pool.length ? pool : cvs;
  if (!candidates.length) return null;
  const rank = { apply: 0, stretch: 1, skip: 2 } as const;
  const compared = (compare?.results ?? [])
    .filter((r) => candidates.some((c) => c.id === r.cv_id))
    .sort((a, b) => rank[a.verdict] - rank[b.verdict] || b.counts.matched - a.counts.matched || b.counts.partial - a.counts.partial)[0];
  if (compared) return { cv: candidates.find((c) => c.id === compared.cv_id)!, why: "best in Compare my CVs" };
  const best = [...candidates].sort((a, b) => quickFit(reqs, b.text).score - quickFit(reqs, a.text).score)[0];
  return { cv: best, why: "closest to this job's requirements" };
}
