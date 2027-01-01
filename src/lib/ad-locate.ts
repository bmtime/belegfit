/**
 * Finds where a requirement came from in the original job ad, so the user can check it.
 * Runs in code, like the CV grounding check: the model gives its quote, code finds it.
 */

export type AdSpan = {
  start: number;
  end: number;
  /** "exact": the ad's own words were found. "closest": best matching passage, as a fallback. */
  how: "exact" | "closest";
};

/** Normalized text plus a map from each normalized character back to its offset in the original. */
function normWithMap(s: string): { text: string; map: number[] } {
  let text = "";
  const map: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < s.length; i++) {
    const base = s[i].normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    for (const ch of base) {
      if (/[\p{L}\p{N}]/u.test(ch)) {
        text += ch;
        map.push(i);
        lastSpace = false;
      } else if (!lastSpace) {
        text += " ";
        map.push(i);
        lastSpace = true;
      }
    }
  }
  if (text.endsWith(" ")) {
    text = text.slice(0, -1);
    map.pop();
  }
  return { text, map };
}

function norm(s: string): string {
  return normWithMap(s).text;
}

const STOP = new Set(
  (
    "and or the a an of to in for with on at by as is are be you your we our will from this that have has " +
    "und oder der die das ein eine mit von zu im in fur sie wir ihr et ou le la les un une des de du avec pour vous nous " +
    "experience years year strong good very"
  ).split(" "),
);

function tokens(s: string): string[] {
  return norm(s)
    .split(" ")
    .filter((t) => t.length >= 3 && !STOP.has(t));
}

/** Lines and sentences of the ad, with their offsets. */
function segments(ad: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const re = /[^\n.;!?]+[.;!?]?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ad))) {
    let start = m.index;
    let end = m.index + m[0].length;
    while (start < end && /\s|[-•*·–]/.test(ad[start])) start++;
    while (end > start && /\s/.test(ad[end - 1])) end--;
    if (end - start >= 3) out.push({ start, end });
  }
  return out;
}

export function locateInAd(ad: string, source: string | null | undefined, text: string): AdSpan | null {
  if (!ad) return null;
  const { text: nad, map } = normWithMap(ad);

  // 1. The ad's own words, as the model copied them.
  const q = source ? norm(source) : "";
  if (q.length >= 4) {
    const i = nad.indexOf(q);
    if (i >= 0) {
      const start = map[i];
      const end = map[i + q.length - 1] + 1;
      return { start, end, how: "exact" };
    }
  }

  // 2. Fall back to the line or sentence that shares the most words.
  const want = new Set([...tokens(source ?? ""), ...tokens(text)]);
  if (want.size === 0) return null;
  let best: { start: number; end: number; score: number } | null = null;
  for (const seg of segments(ad)) {
    const have = new Set(tokens(ad.slice(seg.start, seg.end)));
    let hits = 0;
    for (const t of want) {
      if (have.has(t) || [...have].some((h) => h.length >= 5 && t.length >= 5 && (h.startsWith(t.slice(0, 5)) || t.startsWith(h.slice(0, 5))))) hits++;
    }
    if (hits === 0) continue;
    // Prefer short, focused passages over long paragraphs that share words by chance.
    const score = hits / want.size - Math.min(have.size, 40) / 400;
    if (!best || score > best.score) best = { ...seg, score };
  }
  if (!best || best.score < 0.25) return null;
  return { start: best.start, end: best.end, how: "closest" };
}

/** A few sentences around the span, for the hover preview. */
export function excerpt(ad: string, span: AdSpan, around = 180): { before: string; hit: string; after: string } {
  let s = Math.max(0, span.start - around);
  let e = Math.min(ad.length, span.end + around);
  if (s > 0) {
    const sp = ad.indexOf(" ", s);
    if (sp > 0 && sp < span.start) s = sp + 1;
  }
  if (e < ad.length) {
    const sp = ad.lastIndexOf(" ", e);
    if (sp > span.end) e = sp;
  }
  return {
    before: (s > 0 ? "…" : "") + ad.slice(s, span.start),
    hit: ad.slice(span.start, span.end),
    after: ad.slice(span.end, e) + (e < ad.length ? "…" : ""),
  };
}

/** Non-overlapping spans, in order, for highlighting the full ad. */
export function layoutSpans<T extends { span: AdSpan }>(items: T[]): T[] {
  const sorted = [...items].sort((a, b) => a.span.start - b.span.start);
  const out: T[] = [];
  let lastEnd = -1;
  for (const it of sorted) {
    if (it.span.start >= lastEnd) {
      out.push(it);
      lastEnd = it.span.end;
    }
  }
  return out;
}
