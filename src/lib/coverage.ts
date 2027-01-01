import { normalize, numberCv, ruleVerdict } from "./grounding";
import type { MasterLine } from "./master";
import type { GroundedMatch, MasterHint, Requirement, VerdictValue } from "./schemas";

/**
 * Fit check v4: one match against all your material at once.
 *
 * Every line of every CV and the usable lines of your Career Master go into one pool. A line that
 * appears in several CVs is sent once and remembers where it lives. The AI says, per requirement,
 * which pool lines support it; code checks each quote, then works out per CV (only its own lines)
 * and for everything together ("potential"), and picks one of four decisions.
 */

export type DocKind = "cv" | "linkedin" | "tailored" | "master";
export type CoverageDoc = { id: string; name: string; kind: DocKind; sendable: boolean };
export type Strength = "matched" | "partial" | "missing";
export type PoolLine = { id: string; text: string; at: { doc: string; n: number }[]; item?: string };
export type PoolEvidence = { line: string; quote: string; strength: "matched" | "partial" };
export type CoverageRow = {
  req_id: string;
  potential: Strength;
  by: Record<string, Strength>;
  evidence: (PoolEvidence & { text: string; docs: string[] })[];
  note: string;
};
export type DecisionKind = "send" | "adjust" | "tailor" | "no_tailor";
export type Addition = { req_id: string; requirement: string; type: "must" | "nice"; text: string; from: string; from_name: string; now: Strength };
export type Decision = {
  kind: DecisionKind;
  cv_id: string | null;
  cv_name: string;
  /** For "adjust": the lines to add to that CV, one per requirement. */
  add: Addition[];
  /** Must-haves nothing of yours covers. */
  gaps: string[];
  why: string;
};
export type Coverage = {
  docs: CoverageDoc[];
  rows: CoverageRow[];
  verdicts: Record<string, VerdictValue>;
  potential: VerdictValue;
  decision: Decision;
  /** Quotes that didn't check out and were dropped. */
  rejected: number;
};

export const MASTER_ID = "master";
/** Up to this many missing points can be added to a CV; more means a tailored CV. */
export const ADJUST_LIMIT = 3;
const MAX_LINES_PER_DOC = 400;

export function docKind(name: string): Exclude<DocKind, "master"> {
  if (/linkedin/i.test(name)) return "linkedin";
  if (/tailored/i.test(name)) return "tailored";
  return "cv";
}

/** Builds the pool. Lines under 3 characters are left out; identical lines (ignoring case and punctuation) are sent once. */
export function buildPool(cvs: { id: string; text: string }[], master: MasterLine[] | undefined): PoolLine[] {
  const byKey = new Map<string, PoolLine>();
  const out: PoolLine[] = [];
  const add = (doc: string, n: number, text: string, item?: string) => {
    const key = normalize(text);
    if (key.length < 3) return;
    const hit = byKey.get(key);
    if (hit) {
      if (!hit.at.some((a) => a.doc === doc)) hit.at.push({ doc, n });
      return;
    }
    const line: PoolLine = { id: `E${out.length + 1}`, text, at: [{ doc, n }], ...(item ? { item } : {}) };
    byKey.set(key, line);
    out.push(line);
  };
  for (const cv of cvs) for (const l of numberCv(cv.text).slice(0, MAX_LINES_PER_DOC)) add(cv.id, l.n, l.text);
  for (const l of master ?? []) add(MASTER_ID, l.n, l.text, l.item);
  return out;
}

/**
 * Each line says which sources it's in, as letters (A, B, ... for CVs, M for the Master), so the
 * AI can give the best line for every source, not just the best few overall. Without this, CVs
 * that word the same experience differently lose out to whichever wording the AI happened to pick.
 */
export function sourceLetters(pool: PoolLine[]): Map<string, string> {
  const docs: string[] = [];
  for (const l of pool) for (const a of l.at) if (!docs.includes(a.doc)) docs.push(a.doc);
  const out = new Map<string, string>();
  let k = 0;
  for (const d of docs) out.set(d, d === MASTER_ID ? "M" : String.fromCharCode(65 + (k++ % 26)));
  return out;
}

export function poolForPrompt(pool: PoolLine[]): string {
  const letters = sourceLetters(pool);
  return pool.map((l) => `[${l.id} · ${l.at.map((a) => letters.get(a.doc)).join(",")}] ${l.text}`).join("\n");
}

const RANK: Record<Strength, number> = { missing: 0, partial: 1, matched: 2 };
const better = (a: Strength, b: Strength): Strength => (RANK[a] >= RANK[b] ? a : b);

/**
 * The grounding check: a quote must be at least 3 characters and appear in the line it cites
 * (ignoring case, accents and punctuation). If it's in another pool line, that line is used
 * instead. Anything else is dropped.
 */
export function groundPool(
  reqs: Requirement[],
  raw: { req_id: string; evidence: PoolEvidence[]; note?: string }[],
  pool: PoolLine[],
): { rows: Omit<CoverageRow, "by" | "potential">[]; rejected: number } {
  const byId = new Map(pool.map((l) => [l.id, l]));
  const norm = new Map(pool.map((l) => [l.id, normalize(l.text)]));
  const answers = new Map(raw.map((r) => [r.req_id, r]));
  let rejected = 0;
  const rows = reqs.map((q) => {
    const a = answers.get(q.id);
    const ev: CoverageRow["evidence"] = [];
    for (const e of a?.evidence ?? []) {
      const quote = normalize(e.quote ?? "");
      if (quote.length < 3) {
        rejected++;
        continue;
      }
      let line = byId.get(e.line);
      if (!line || !norm.get(line.id)!.includes(quote)) line = pool.find((l) => norm.get(l.id)!.includes(quote));
      if (!line) {
        rejected++;
        continue;
      }
      if (ev.some((x) => x.line === line!.id)) continue;
      ev.push({ line: line.id, quote: e.quote, strength: e.strength === "matched" ? "matched" : "partial", text: line.text, docs: line.at.map((x) => x.doc) });
    }
    return { req_id: q.id, evidence: ev, note: a?.note ?? "" };
  });
  return { rows, rejected };
}

/** Each document's strength per requirement, from the evidence lines it contains. */
export function strengths(rows: Omit<CoverageRow, "by" | "potential">[], docs: CoverageDoc[]): CoverageRow[] {
  return rows.map((r) => {
    const by: Record<string, Strength> = {};
    for (const d of docs) {
      let s: Strength = "missing";
      for (const e of r.evidence) if (e.docs.includes(d.id)) s = better(s, e.strength);
      by[d.id] = s;
    }
    const potential = Object.values(by).reduce<Strength>((a, b) => better(a, b), "missing");
    return { ...r, by, potential };
  });
}

const asMatches = (reqs: Requirement[], rows: CoverageRow[], pick: (r: CoverageRow) => Strength): GroundedMatch[] =>
  reqs.map((q) => {
    const r = rows.find((x) => x.req_id === q.id);
    return { req_id: q.id, status: r ? pick(r) : "missing", cv_lines: [], quote: "", note: "", downgraded: false };
  });

const VRANK: Record<VerdictValue, number> = { apply: 0, stretch: 1, skip: 2 };

/** The rule's verdict per document and for everything together. */
export function verdicts(reqs: Requirement[], rows: CoverageRow[], docs: CoverageDoc[]) {
  const out: Record<string, VerdictValue> = {};
  for (const d of docs) out[d.id] = ruleVerdict(reqs, asMatches(reqs, rows, (r) => r.by[d.id] ?? "missing"));
  return { byDoc: out, potential: ruleVerdict(reqs, asMatches(reqs, rows, (r) => r.potential)) };
}

/** What would have to be added to a CV to reach the potential: requirements that count and are weaker in it than overall. */
function additions(reqs: Requirement[], rows: CoverageRow[], cvId: string, docs: CoverageDoc[]): Addition[] {
  const name = (id: string) => docs.find((d) => d.id === id)?.name ?? id;
  const out: Addition[] = [];
  for (const q of reqs) {
    if (q.type !== "must" && q.type !== "nice") continue;
    const r = rows.find((x) => x.req_id === q.id);
    if (!r) continue;
    const now = r.by[cvId] ?? "missing";
    if (RANK[r.potential] <= RANK[now]) continue;
    // Best line from elsewhere: strongest first, then the Master over other CVs (it's your own record).
    const src = [...r.evidence]
      .filter((e) => !e.docs.includes(cvId))
      .sort((a, b) => RANK[b.strength] - RANK[a.strength] || Number(b.docs.includes(MASTER_ID)) - Number(a.docs.includes(MASTER_ID)))[0];
    if (!src) continue;
    const from = src.docs.includes(MASTER_ID) ? MASTER_ID : src.docs[0];
    out.push({ req_id: q.id, requirement: q.text, type: q.type as "must" | "nice", text: src.text, from, from_name: from === MASTER_ID ? "Career Master" : name(from), now });
  }
  // Must-haves first.
  return out.sort((a, b) => Number(a.type === "nice") - Number(b.type === "nice"));
}

const score = (reqs: Requirement[], rows: CoverageRow[], id: string) =>
  reqs.reduce((s, q) => {
    if (q.type !== "must" && q.type !== "nice") return s;
    const st = rows.find((r) => r.req_id === q.id)?.by[id] ?? "missing";
    return s + (q.type === "must" ? 2 : 1) * RANK[st];
  }, 0);

/**
 * One decision per job:
 * - send: a CV you can send already gets "apply";
 * - adjust: everything you have gets "apply", and a CV gets there by adding up to ADJUST_LIMIT must-have points;
 * - tailor: everything you have gets "apply", but no CV is that close;
 * - no_tailor: even everything you have doesn't get "apply" (the best CV to send is still named).
 */
export function decide(reqs: Requirement[], rows: CoverageRow[], docs: CoverageDoc[], byDoc: Record<string, VerdictValue>, potential: VerdictValue): Decision {
  const sendable = docs.filter((d) => d.sendable);
  const ranked = [...sendable].sort((a, b) => VRANK[byDoc[a.id]] - VRANK[byDoc[b.id]] || score(reqs, rows, b.id) - score(reqs, rows, a.id));
  const best = ranked[0];
  const gaps = reqs.filter((q) => q.type === "must" && rows.find((r) => r.req_id === q.id)?.potential === "missing").map((q) => q.text);
  if (!best) return { kind: potential === "apply" ? "tailor" : "no_tailor", cv_id: null, cv_name: "", add: [], gaps, why: "You have no CV to send yet." };
  if (byDoc[best.id] === "apply") return { kind: "send", cv_id: best.id, cv_name: best.name, add: [], gaps: [], why: `${best.name} already meets the must-haves.` };
  if (potential !== "apply") {
    return {
      kind: "no_tailor",
      cv_id: best.id,
      cv_name: best.name,
      add: [],
      gaps,
      why:
        potential === "skip"
          ? "Even counting everything in your CVs and Career Master, key must-haves are missing. A new CV wouldn't change that."
          : "Even counting everything you have, this stays a stretch. If you apply, send the CV below as it is and address the gap in your letter.",
    };
  }
  // Fewest must-have additions wins; then fewest additions overall; then the better CV.
  const options = ranked.map((d) => {
    const add = additions(reqs, rows, d.id, docs);
    return { d, add, musts: add.filter((a) => a.type === "must").length };
  });
  options.sort((a, b) => a.musts - b.musts || a.add.length - b.add.length);
  const o = options[0];
  if (o.musts <= ADJUST_LIMIT) {
    const add = o.add.filter((a) => a.type === "must").concat(o.add.filter((a) => a.type === "nice")).slice(0, ADJUST_LIMIT + 2);
    return {
      kind: "adjust",
      cv_id: o.d.id,
      cv_name: o.d.name,
      add,
      gaps: [],
      why: `Your material meets the must-haves. ${o.d.name} gets there with ${o.musts} more must-have point${o.musts === 1 ? "" : "s"} from your other material.`,
    };
  }
  return {
    kind: "tailor",
    cv_id: best.id,
    cv_name: best.name,
    add: [],
    gaps: [],
    why: `Your material meets the must-haves, but every CV is missing ${o.musts} or more of them. A CV built for this job is worth it; it starts from ${best.name}.`,
  };
}

/** The classic per-CV match list, for the rest of the report (notes, drafts, interview prep), built from the pool. */
export function matchesFor(reqs: Requirement[], rows: CoverageRow[], pool: PoolLine[], cvId: string): GroundedMatch[] {
  const byId = new Map(pool.map((l) => [l.id, l]));
  return reqs.map((q) => {
    const r = rows.find((x) => x.req_id === q.id);
    const ev = (r?.evidence ?? []).filter((e) => e.docs.includes(cvId)).sort((a, b) => RANK[b.strength] - RANK[a.strength])[0];
    if (!r || !ev) return { req_id: q.id, status: "missing", cv_lines: [], quote: "", note: r?.note || "Not in this CV.", downgraded: false };
    const n = byId.get(ev.line)!.at.find((a) => a.doc === cvId)!.n;
    return { req_id: q.id, status: ev.strength, cv_lines: [n], quote: ev.quote, note: r.note, downgraded: false };
  });
}

/** Master evidence for rows the CV doesn't fully cover, in the shape the report already shows. */
export function masterHintsFor(rows: CoverageRow[], pool: PoolLine[], cvId: string): Record<string, MasterHint> {
  const byId = new Map(pool.map((l) => [l.id, l]));
  const out: Record<string, MasterHint> = {};
  for (const r of rows) {
    const cv = r.by[cvId] ?? "missing";
    const m = r.by[MASTER_ID] ?? "missing";
    if (m === "missing" || RANK[m] <= RANK[cv]) continue;
    const ev = r.evidence.filter((e) => e.docs.includes(MASTER_ID)).sort((a, b) => RANK[b.strength] - RANK[a.strength])[0];
    const line = byId.get(ev.line)!;
    out[r.req_id] = { status: ev.strength, quote: ev.quote, line: line.at.find((a) => a.doc === MASTER_ID)!.n, item: line.item ?? "", note: r.note };
  }
  return out;
}
