/**
 * The Career Master: a private inventory of everything you've done, with the wording
 * that's safe to use. It is never sent to employers. Belegfit uses it to:
 *  - show, per requirement, what the Master covers that the chosen CV doesn't,
 *  - check drafts and CVs against your wording rules (in code),
 *  - compare dates and titles across your CVs and LinkedIn.
 *
 * Reading the document is rule-based: nothing here is written by AI.
 */
import { normalize } from "./grounding";

export type MasterPoint = { id: string; text: string; confirm: boolean };
export type MasterItem = {
  id: string;
  section: string;
  title: string;
  org: string;
  dates: string;
  meta: string;
  role: MasterPoint | null;
  points: MasterPoint[];
  bestFor: string[];
  careful: string[];
};
export type MasterJob = { period: string; title: string; org: string; notes: string };
export type Master = {
  employment: MasterJob[];
  items: MasterItem[];
  education: MasterPoint[];
  skills: { area: string; items: string }[];
  rules: string[];
  other: { section: string; lines: string[] }[];
};

export type AvoidRule = { phrase: string; reason: string; instead?: string };
export type WordingRules = { avoid: AvoidRule[]; led_only: string[] };
export type MasterData = { master: Master; rules: WordingRules; rules_by: "ai" | "rules" | "you"; consistency?: ConsistencyReport | null };

export const pointId = (text: string) => normalize(text).slice(0, 80);
const point = (text: string): MasterPoint => ({ id: pointId(text), text, confirm: /\bCONFIRM\b/.test(text) });

/** A heading is a line in capitals (text in brackets may be lower case). */
function isHeading(l: string): boolean {
  const main = l.replace(/\([^)]*\)/g, "").trim();
  const letters = main.replace(/[^\p{L}]/gu, "");
  const words = main.split(/\s+/).filter((w) => w.replace(/[^\p{L}]/gu, "").length >= 3);
  // "AI / ML" in a table is not a heading: ask for two real words, or one long one.
  const enough = words.length >= 2 || (words.length === 1 && words[0].length >= 6);
  return enough && letters.length >= 4 && main.length <= 70 && letters === letters.toUpperCase() && !/[.:]$/.test(main);
}

const DATES = /((?:[A-Z][a-z]{2,8}(?:\/[A-Z][a-z]{2,8})? )?(?:19|20)\d{2})\s*[-–]\s*((?:[A-Z][a-z]{2,8} )?(?:19|20)\d{2}|present|now|Present)/;

/** A project or job line: "3. GenAI research assistant  2023 - 2024" or "RouteRank - Full Stack Developer  Sep 2015 - Sep 2016". */
function itemHeader(l: string): { title: string; org: string; meta: string; dates: string } | null {
  const numbered = l.match(/^(\d+)\.\s+(.*)$/);
  // "RouteRank - Full Stack Developer  Sep 2015 - Sep 2016" (dates at the end; two spaces optional).
  const endDates = l.match(new RegExp(`\\s+(${DATES.source})\\s*$`));
  const dated = !numbered && (/\s{2,}/.test(l) || (endDates && /\s[-–]\s/.test(l.slice(0, endDates.index)))) && DATES.test(l) ? l : null;
  if (!numbered && !dated) return null;
  const head = numbered ? numbered[2] : l;
  let [main, ...rest] = head.split(/\s{2,}/);
  if (!rest.length && endDates && !numbered) {
    main = head.slice(0, endDates.index);
    rest = [endDates[1]];
  }
  const meta = rest.join("  ").trim();
  let title = main.trim();
  let org = "";
  // "RouteRank - Full Stack Developer"
  const dash = !numbered && title.match(/^(.+?)\s+[-–]\s+(.+)$/);
  if (dash) {
    org = dash[1];
    title = dash[2];
  }
  const dm = meta.match(DATES);
  return { title, org, meta, dates: dm ? dm[0] : "" };
}

const ITEM_SECTION = /project|role|experience|task/;

/**
 * Adds a point to one project or job in the Master's text, after its last point (before the next
 * project or heading), so the layout stays readable for parseMaster. Null if the item isn't found.
 */
export function insertPoint(text: string, itemId: string, pointText: string): string | null {
  const clean = pointText.replace(/\s+/g, " ").trim();
  if (!clean) return null;
  const raw = text.split(/\r?\n/);
  let inItems = false;
  let start = -1;
  let last = -1;
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i].trim();
    if (!l) continue;
    if (isHeading(l)) {
      if (start >= 0) break;
      inItems = ITEM_SECTION.test(l.toLowerCase()) && !/glance|employment|skill|education|wording|rules/.test(l.toLowerCase());
      continue;
    }
    if (!inItems) continue;
    const h = itemHeader(l);
    if (h) {
      if (start >= 0) break;
      if (pointId(`${h.org} ${h.title}`) === itemId) start = last = i;
      continue;
    }
    if (start >= 0) last = i;
  }
  if (start < 0) return null;
  // Points sit before "Best for:" and "Careful:" lines when the item has them.
  let at = last;
  while (at > start && /^(Best for|Careful)\s*:/i.test(raw[at].trim())) at--;
  const indent = raw[at].match(/^\s*/)?.[0] ?? "";
  const bullet = raw[at].trim().match(/^([-•*–])\s+/)?.[1];
  raw.splice(at + 1, 0, `${indent}${bullet ? `${bullet} ` : ""}${clean}`);
  return raw.join("\n");
}

export function parseMaster(text: string): Master {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/g, "").replace(/^\s+/g, ""))
    .filter((l) => l.trim());
  const m: Master = { employment: [], items: [], education: [], skills: [], rules: [], other: [] };
  const sections: { title: string; lines: string[] }[] = [];
  for (const l of lines) {
    if (isHeading(l)) sections.push({ title: l, lines: [] });
    else if (sections.length) sections[sections.length - 1].lines.push(l);
  }

  for (const s of sections) {
    const t = s.title.toLowerCase();
    if (/glance|employment/.test(t)) {
      // A 4-column table: Period, Title, Employer, Notes.
      const cells = s.lines;
      const start = cells.findIndex((c) => /^notes$/i.test(c)) + 1;
      for (let i = start; i + 3 < cells.length + 1; i += 4) {
        if (!cells[i]) break;
        m.employment.push({ period: cells[i], title: cells[i + 1] ?? "", org: cells[i + 2] ?? "", notes: cells[i + 3] ?? "" });
      }
    } else if (/skill/.test(t)) {
      const cells = s.lines;
      const start = /^area$/i.test(cells[0] ?? "") && /^items$/i.test(cells[1] ?? "") ? 2 : 0;
      for (let i = start; i + 1 < cells.length; i += 2) m.skills.push({ area: cells[i], items: cells[i + 1] });
    } else if (/education/.test(t)) {
      m.education.push(...s.lines.map(point));
    } else if (/wording|rules/.test(t)) {
      m.rules.push(...s.lines);
    } else if (/project|role|experience|task/.test(t)) {
      let cur: MasterItem | null = null;
      for (const l of s.lines) {
        const h = itemHeader(l);
        if (h) {
          cur = { id: pointId(`${h.org} ${h.title}`), section: s.title, title: h.title, org: h.org, dates: h.dates, meta: h.meta, role: null, points: [], bestFor: [], careful: [] };
          m.items.push(cur);
          continue;
        }
        if (!cur) continue;
        const kv = l.match(/^(Your role|Best for|Careful)\s*:\s*(.*)$/i);
        if (kv) {
          const k = kv[1].toLowerCase();
          if (k === "your role") cur.role = point(kv[2]);
          else if (k === "best for") cur.bestFor = kv[2].replace(/\.$/, "").split(/\s*,\s*/).filter(Boolean);
          else cur.careful.push(kv[2]);
        } else cur.points.push(point(l));
      }
    } else {
      m.other.push({ section: s.title, lines: s.lines });
    }
  }
  return m;
}

/** Every point that still needs your OK before Belegfit may use it. */
export function confirmList(m: Master): { id: string; text: string; where: string }[] {
  const out: { id: string; text: string; where: string }[] = [];
  for (const it of m.items) {
    for (const p of [it.role, ...it.points]) if (p?.confirm) out.push({ id: p.id, text: p.text, where: it.title });
  }
  for (const p of m.education) if (p.confirm) out.push({ id: p.id, text: p.text, where: "Education" });
  return out;
}

const stripConfirm = (t: string) =>
  t
    .split(/(?<=[.;])\s+/)
    .filter((s) => !/\bCONFIRM\b/.test(s))
    .join(" ")
    .trim();

export type MasterLine = { n: number; text: string; item: string };

/**
 * The lines the AI may quote from: titles, roles, points, earlier roles, education and skills.
 * Never the "Careful" and "Best for" notes, the wording rules, or points still waiting for your OK.
 */
export function usableLines(m: Master, confirmed: string[] = []): MasterLine[] {
  const ok = new Set(confirmed);
  const out: { text: string; item: string }[] = [];
  const use = (p: MasterPoint | null, item: string) => {
    if (!p) return;
    if (p.confirm && !ok.has(p.id)) return;
    const t = p.confirm ? stripConfirm(p.text) : p.text;
    if (t) out.push({ text: t, item });
  };
  for (const j of m.employment) out.push({ text: `${j.title}, ${j.org}, ${j.period}`, item: "Employment" });
  for (const it of m.items) {
    out.push({ text: [it.org, it.title].filter(Boolean).join(": "), item: it.title });
    use(it.role, it.title);
    for (const p of it.points) use(p, it.title);
  }
  for (const p of m.education) use(p, "Education");
  for (const s of m.skills) out.push({ text: `${s.area}: ${s.items}`, item: "Skills" });
  return out.filter((l) => l.text.trim()).map((l, i) => ({ n: i + 1, ...l }));
}

export const linesForPrompt = (ls: MasterLine[]) => ls.map((l) => `[${l.n}] ${l.text}`).join("\n");
export const linesAsText = (ls: MasterLine[]) => ls.map((l) => l.text).join("\n");

// ---------------------------------------------------------------------------
// Wording rules

const NEG = /\b(never|no|not|don'?t|do not|avoid|without)\b/i;
const POS = /\b(write|say|use|keep)\b/i;
const GENERIC = new Set("the and of for with platform suite technical work direction delivery digital tool tools project only".split(" "));

/**
 * Rules from the "Careful" notes and the wording rules, without AI: quoted phrases after
 * never / no / not become phrases to avoid; "'Led' only for: a, b and c" becomes the led list.
 * The AI version (extractRulesPrompt) finds more; this is the fallback and the mock.
 */
export function rulesFromText(m: Master): WordingRules {
  const avoid: AvoidRule[] = [];
  let led: string[] = [];
  const sources = [...m.items.flatMap((i) => i.careful), ...m.rules];
  for (const line of sources) {
    const ledM = line.match(/['‘’"]?Led['‘’"]?\s+only\s+for\s*:?\s*(.+?)(?:\.\s|$)/i);
    if (ledM) {
      led = ledM[1]
        .split(/\s*,\s*|\s+and\s+(?=the\b)/)
        .map(keyword)
        .filter(Boolean);
      continue;
    }
    for (const sentence of line.split(/(?<=\.)\s+/)) {
      const quoted = [...sentence.matchAll(/['‘"]([^'’"]{2,60})['’"]/g)];
      for (const q of quoted) {
        const before = sentence.slice(0, q.index);
        const seg = before.split(/[,;]/).pop() ?? "";
        const positive = POS.test(seg) && !NEG.test(seg);
        // "led" has its own rule (led_only).
        if (NEG.test(before) && !positive && normalize(q[1]) !== "led") avoid.push({ phrase: q[1], reason: sentence.trim() });
      }
      const named = sentence.match(/never name the (?:tool|project|product)\s*\(([^)]+)\)/i);
      if (named) avoid.push({ phrase: named[1], reason: sentence.trim() });
    }
  }
  return { avoid: dedupe(avoid), led_only: led };
}

function keyword(entry: string): string {
  const words = entry.replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter(Boolean);
  const cap = words.find((w) => /^\p{Lu}/u.test(w) && w.length >= 4 && !GENERIC.has(w.toLowerCase()));
  return cap ?? words.find((w) => w.length >= 4 && !GENERIC.has(w.toLowerCase())) ?? "";
}

function dedupe(rs: AvoidRule[]): AvoidRule[] {
  const seen = new Set<string>();
  return rs.filter((r) => {
    const k = normalize(r.phrase);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Keeps only rules whose phrases really appear in the Master (the AI may not invent rules). */
export function groundRules(r: WordingRules, masterText: string): WordingRules {
  const t = normalize(masterText);
  return {
    avoid: dedupe(r.avoid.filter((a) => a.phrase.trim().length >= 2 && t.includes(normalize(a.phrase)))),
    led_only: r.led_only.filter((k) => k.trim().length >= 3 && t.includes(normalize(k))),
  };
}

export type LintIssue = { kind: "avoid" | "led"; match: string; reason: string; instead?: string; excerpt: string };

/** Checks text against your wording rules. Pure code: the same text always gives the same result. */
export function lintText(text: string, rules: WordingRules | null | undefined): LintIssue[] {
  if (!rules || !text) return [];
  const issues: LintIssue[] = [];
  const low = text.toLowerCase();
  for (const a of rules.avoid) {
    const p = a.phrase.toLowerCase();
    if (!p) continue;
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRe(p)}(?=$|[^\\p{L}\\p{N}])`, "giu");
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(low))) {
      const at = mm.index + mm[1].length;
      issues.push({ kind: "avoid", match: text.slice(at, at + p.length), reason: a.reason, instead: a.instead, excerpt: around(text, at, p.length) });
    }
  }
  if (rules.led_only.length) {
    const keys = rules.led_only.map((k) => normalize(k));
    for (const s of sentences(text)) {
      const re = /\bled\b/gi;
      let mm: RegExpExecArray | null;
      while ((mm = re.exec(s.text))) {
        const n = normalize(s.text);
        if (!keys.some((k) => n.includes(k))) {
          issues.push({
            kind: "led",
            match: s.text.slice(mm.index, mm.index + 3),
            reason: `Your rule: "led" only for ${rules.led_only.join(", ")}.`,
            instead: "built, owned or contributed",
            excerpt: s.text.trim().slice(0, 160),
          });
        }
      }
    }
  }
  return issues;
}

function sentences(text: string): { text: string }[] {
  return text
    .split(/\n+|(?<=[.!?])\s+/)
    .map((t) => ({ text: t }))
    .filter((s) => s.text.trim());
}

function around(text: string, at: number, len: number): string {
  const s = Math.max(0, at - 50);
  const e = Math.min(text.length, at + len + 50);
  return (s > 0 ? "…" : "") + text.slice(s, e).replace(/\s+/g, " ").trim() + (e < text.length ? "…" : "");
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------------------------------------------------------------------------
// Consistency: dates, titles and names across documents

export type DocRole = { org: string; title: string; start: string; end: string };
export type ConsistencyIssue = { doc: string; kind: "dates" | "title" | "missing" | "school"; text: string; doc_value: string; master_value: string };
export type ConsistencyReport = { at: string; model: string; docs: { name: string; roles: number; issues: number }[]; issues: ConsistencyIssue[] };

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** "Apr/May 2025" gives both months. "present" is open. */
function parsePoint(s: string): { year: number; months: number[] } | "present" | null {
  const t = s.toLowerCase().trim();
  if (!t) return null;
  if (/present|now|today|heute|aujourd/.test(t)) return "present";
  const y = t.match(/(19|20)\d{2}/);
  if (!y) return null;
  const months = MONTHS.map((m, i) => (new RegExp(`\\b${m}`).test(t) ? i : -1)).filter((i) => i >= 0);
  return { year: Number(y[0]), months };
}

function samePoint(a: string, b: string): boolean {
  const pa = parsePoint(a);
  const pb = parsePoint(b);
  if (!pa || !pb) return true; // nothing to compare
  if (pa === "present" || pb === "present") return pa === pb;
  if (pa.year !== pb.year) return false;
  if (!pa.months.length || !pb.months.length) return true; // a year alone agrees with any month
  return pa.months.some((m) => pb.months.includes(m));
}

function splitPeriod(p: string): [string, string] {
  const [a, b = ""] = p.split(/\s+[-–]\s+|\s*[–]\s*/);
  return [a ?? "", b];
}

const tokens = (s: string) =>
  normalize(s)
    .split(" ")
    .filter((w) => w.length >= 3 && !["the", "and", "via", "for", "team", "research", "university", "ltd", "sagl", "inc", "plc"].includes(w));

function orgScore(a: string, b: string): number {
  const ta = new Set(tokens(a));
  const tb = tokens(b);
  if (!ta.size || !tb.length) return 0;
  return tb.filter((t) => ta.has(t)).length / Math.min(ta.size, tb.length);
}

const cleanTitle = (t: string) => normalize(t.replace(/\([^)]*\)/g, ""));

/** Master roles: the employment table, with earlier-role titles as the fallback. */
export function masterRoles(m: Master): { org: string; title: string; period: string }[] {
  const rows = m.employment.map((j) => ({ org: j.org, title: j.title, period: j.period }));
  for (const it of m.items) {
    if (it.org && it.dates && !rows.some((r) => orgScore(r.org, it.org) >= 0.5 && cleanTitle(r.title) === cleanTitle(it.title))) {
      rows.push({ org: it.org, title: it.title, period: it.dates });
    }
  }
  return rows;
}

export function compareRoles(docName: string, roles: DocRole[], m: Master): ConsistencyIssue[] {
  const master = masterRoles(m);
  const issues: ConsistencyIssue[] = [];
  for (const r of roles) {
    // Best match: same organisation, then the closest title, then overlapping years.
    const cands = master
      .map((x) => {
        const [s, e] = splitPeriod(x.period);
        const yearsOverlap = samePoint(r.start, s) || samePoint(r.end, e) ? 1 : 0;
        const titleHit = cleanTitle(x.title) === cleanTitle(r.title) ? 2 : tokens(x.title).some((t) => tokens(r.title).includes(t)) ? 1 : 0;
        return { x, s, e, score: orgScore(x.org, r.org) * 3 + titleHit + yearsOverlap };
      })
      .filter((c) => orgScore(c.x.org, r.org) >= 0.5)
      .sort((a, b) => b.score - a.score);
    const best = cands[0];
    const label = `${r.title} at ${r.org}`;
    if (!best) {
      issues.push({ doc: docName, kind: "missing", text: `${label} isn't in your Master.`, doc_value: [r.start, r.end].filter(Boolean).join(" – "), master_value: "" });
      continue;
    }
    if (!samePoint(r.start, best.s) || !samePoint(r.end, best.e)) {
      issues.push({ doc: docName, kind: "dates", text: `Dates differ for ${label}.`, doc_value: `${r.start} – ${r.end || "?"}`, master_value: best.x.period });
    }
    if (cleanTitle(best.x.title) !== cleanTitle(r.title)) {
      issues.push({ doc: docName, kind: "title", text: `Job title differs at ${r.org}.`, doc_value: r.title, master_value: best.x.title });
    }
  }
  return issues;
}

export function compareSchools(docName: string, schools: string[], m: Master): ConsistencyIssue[] {
  const lines = m.education.map((e) => e.text);
  const out: ConsistencyIssue[] = [];
  for (const s of schools) {
    const ts = tokens(s);
    if (!ts.length) continue;
    // "Electronic" and "Electro-", "Communication" and "Communications" count as the same word.
    const like = (a: string, b: string) => a === b || (a.length >= 6 && b.length >= 6 && a.slice(0, 6) === b.slice(0, 6));
    const best = lines
      .map((l) => ({ l, hit: ts.filter((t) => tokens(l).some((u) => like(t, u))).length / ts.length }))
      .sort((a, b) => b.hit - a.hit)[0];
    if (!best || best.hit < 0.4) continue;
    if (!normalize(best.l).includes(normalize(s))) {
      out.push({ doc: docName, kind: "school", text: "School named differently.", doc_value: s, master_value: best.l });
    }
  }
  return out;
}

/** "Alex_Example_CV_AI_Engineer_2026" and friends → "AI Engineer 2026", ... */
export function shortNames(bases: string[]): string[] {
  const clean = (s: string) => s.replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  if (bases.length < 2) return bases.map((b) => clean(b).slice(0, 60));
  const words = bases.map((b) => clean(b).split(" "));
  let pre = 0;
  while (words.every((w) => w.length > pre + 1 && w[pre] === words[0][pre])) pre++;
  let suf = 0;
  while (words.every((w) => w.length > pre + suf + 1 && w[w.length - 1 - suf] === words[0][words[0].length - 1 - suf])) suf++;
  return words.map((w) => w.slice(pre, w.length - suf).join(" ").slice(0, 60) || clean(bases[0]).slice(0, 60));
}
