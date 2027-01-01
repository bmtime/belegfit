import type { GroundedMatch, Match, Requirement, VerdictValue } from "./schemas";

export type CvLine = { n: number; text: string };

/** Numbers the non-empty lines of a CV, starting at 1. */
export function numberCv(text: string): CvLine[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((text, i) => ({ n: i + 1, text }));
}

export function cvForPrompt(lines: CvLine[]): string {
  return lines.map((l) => `[${l.n}] ${l.text}`).join("\n");
}

/** Lower case, no accents, no punctuation, single spaces. */
export function normalize(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The grounding check. It runs in code, not in the model:
 * a "matched" or "partial" requirement keeps its status only if its quote
 * really appears in the CV. Otherwise it becomes "missing" and is flagged.
 */
export function groundMatches(
  requirements: Requirement[],
  matches: Match[],
  cv: CvLine[],
): GroundedMatch[] {
  const byId = new Map(matches.map((m) => [m.req_id, m]));
  return requirements.map((req) => {
    const m = byId.get(req.id);
    if (!m) {
      return {
        req_id: req.id,
        status: "missing",
        cv_lines: [],
        quote: "",
        note: "The model returned no match for this requirement.",
        downgraded: false,
      };
    }
    if (m.status === "missing") {
      return { ...m, cv_lines: [], quote: "", downgraded: false };
    }
    const q = normalize(m.quote);
    // Short quotes like "SQL" can match by accident, so require some substance.
    if (q.length < 3) return downgrade(m, "Quote too short to verify.");

    const cited = cv.filter((l) => m.cv_lines.includes(l.n));
    const hitInCited = cited.find((l) => normalize(l.text).includes(q));
    if (hitInCited) return { ...m, cv_lines: [hitInCited.n], downgraded: false };

    // The quote exists but on another line: keep it, fix the line number.
    const hitAnywhere = cv.find((l) => normalize(l.text).includes(q));
    if (hitAnywhere) return { ...m, cv_lines: [hitAnywhere.n], downgraded: false };

    return downgrade(m, "Quote not found in your CV.");
  });
}

function downgrade(m: Match, why: string): GroundedMatch {
  return {
    ...m,
    status: "missing",
    cv_lines: [],
    note: `${why} Model said "${m.status}": ${m.note}`.trim(),
    downgraded: true,
  };
}

export function countMatches(matches: GroundedMatch[]) {
  return {
    matched: matches.filter((m) => m.status === "matched").length,
    partial: matches.filter((m) => m.status === "partial").length,
    missing: matches.filter((m) => m.status === "missing").length,
    downgraded: matches.filter((m) => m.downgraded).length,
  };
}

/**
 * A simple rule, shown next to the model's verdict, so you can see
 * whether the model adds anything over counting.
 */
export function ruleVerdict(requirements: Requirement[], matches: GroundedMatch[]): VerdictValue {
  const status = new Map(matches.map((m) => [m.req_id, m.status]));
  const musts = requirements.filter((r) => r.type === "must");
  const mustMissing = musts.filter((r) => (status.get(r.id) ?? "missing") === "missing").length;
  const mustPartial = musts.filter((r) => status.get(r.id) === "partial").length;
  // Ads are split into many small must-haves, so a few "partly" rows are normal: allow up to a third.
  if (mustMissing === 0 && mustPartial <= Math.max(1, Math.floor(musts.length / 3))) return "apply";
  if (mustMissing >= 2) return "skip";
  return "stretch";
}

/** Draft bullets must cite real CV lines. Returns how many references were invalid. */
export function badLineRefs(cvLineNumbers: number[], refs: number[][]): number {
  const valid = new Set(cvLineNumbers);
  return refs.reduce((sum, r) => sum + (r.length === 0 ? 1 : r.filter((n) => !valid.has(n)).length), 0);
}

/** Stable key for a requirement, so notes survive re-runs that renumber requirements. */
export function reqKey(text: string): string {
  return normalize(text).slice(0, 120);
}
