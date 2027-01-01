/**
 * One-click Adjust: the fit check said a CV is close and named the lines to add from your other
 * material. The AI proposes where each goes and how to word it; this file checks and applies the
 * proposals in code. Nothing here saves anything: the page shows a preview and saves only on your click.
 */
import type { Addition } from "./coverage";
import { lintText, type WordingRules } from "./master";
import { unsupportedTerms } from "./tailor";

export type AdjustAction = "insert" | "replace";
/** What the AI returns for one addition. `line` counts non-blank CV lines from 1, like the fit check. */
export type ProposedEdit = { id: string; action: AdjustAction; line: number; text: string };
export type AdjustEdit = ProposedEdit & {
  requirement: string;
  from_name: string;
  /** The CV line it goes after (insert) or replaces (replace). */
  anchor: string;
  /** Specific terms not found in your material, and wording-rule problems. Shown, not fixed. */
  warnings: string[];
  /** True when the AI's placement was unusable and the addition is put at the end of the nearest section by code. */
  fallback?: boolean;
};

type Line = { n: number; idx: number; text: string };

/** Non-blank lines numbered from 1, with their index in the raw text (blank lines kept). */
export function numberedLines(text: string): Line[] {
  const raw = text.split(/\r?\n/);
  const out: Line[] = [];
  raw.forEach((l, idx) => {
    if (l.trim()) out.push({ n: out.length + 1, idx, text: l.trim() });
  });
  return out;
}

export function cvForAdjustPrompt(text: string): string {
  return numberedLines(text)
    .map((l) => `[${l.n}] ${l.text}`)
    .join("\n");
}

const BULLET_RE = /^(\s*)([-•*–·]\s+)?/;
const stripBullet = (s: string) => s.trim().replace(/^[-•*–·]\s+/, "").trim();

/**
 * Applies edits to the CV text. Inserts go after their line, with its indent and bullet marker;
 * replacements keep the replaced line's indent and marker. Several inserts after one line keep their order.
 */
export function applyEdits(text: string, edits: Pick<ProposedEdit, "action" | "line" | "text">[]): string {
  const raw = text.split(/\r?\n/);
  const lines = numberedLines(text);
  const byN = new Map(lines.map((l) => [l.n, l]));
  // Bottom-up, so earlier indexes stay valid; inserts after the same line in given order.
  const ordered = edits
    .map((e, i) => ({ e, i, at: byN.get(e.line) }))
    .filter((x): x is { e: (typeof edits)[number]; i: number; at: Line } => !!x.at && !!stripBullet(x.e.text))
    .sort((a, b) => b.at.idx - a.at.idx || b.i - a.i);
  for (const { e, at } of ordered) {
    const m = raw[at.idx].match(BULLET_RE)!;
    const indent = m[1] ?? "";
    const marker = m[2] ?? "";
    const line = `${indent}${marker}${stripBullet(e.text)}`;
    if (e.action === "replace") raw[at.idx] = line;
    else raw.splice(at.idx + 1, 0, line);
  }
  return raw.join("\n");
}

/**
 * Checks the AI's proposals against the additions and the CV. Bad ids are dropped; an addition
 * with no usable proposal gets a code fallback: its line as-is, after the CV's last line.
 */
export function checkEdits(
  proposed: ProposedEdit[],
  additions: Addition[],
  cvText: string,
  material: string[],
  rules?: WordingRules | null,
): AdjustEdit[] {
  const lines = numberedLines(cvText);
  const byN = new Map(lines.map((l) => [l.n, l.text]));
  const out: AdjustEdit[] = [];
  for (const a of additions) {
    const p = proposed.find((x) => x.id === a.req_id && byN.has(x.line) && stripBullet(x.text));
    const last = lines[lines.length - 1];
    const e: ProposedEdit = p
      ? { id: a.req_id, action: p.action === "replace" ? "replace" : "insert", line: p.line, text: stripBullet(p.text) }
      : { id: a.req_id, action: "insert", line: last?.n ?? 1, text: a.text };
    // Replacing a section heading, name or contact line would break the CV: insert instead.
    if (e.action === "replace" && isLayoutLine(byN.get(e.line) ?? "")) e.action = "insert";
    const anchor = byN.get(e.line) ?? "";
    const sources = [a.text, e.action === "replace" ? anchor : "", ...material];
    const warnings = [
      ...unsupportedTerms(e.text, sources).map((t) => `"${t}" isn't in your CVs or Career Master. Check it.`),
      ...lintText(e.text, rules).map((l) => (l.kind === "avoid" ? `Your wording rules say avoid "${l.match}"${l.instead ? `; try "${l.instead}"` : ""}.` : `"${l.match}": your rules keep "led" for the projects you led.`)),
    ];
    out.push({ ...e, requirement: a.requirement, from_name: a.from_name, anchor, warnings, ...(p ? {} : { fallback: true }) });
  }
  return out;
}

function isLayoutLine(s: string): boolean {
  const letters = s.replace(/[^\p{L}]/gu, "");
  return (letters.length >= 3 && letters === letters.toUpperCase()) || /@|https?:\/\/|\+\d{2}\s?\d/.test(s);
}
