/**
 * The cheap part of job search, all in code: filter by title, place and language, drop what you've
 * seen, and rank what's left against your own material. Only the best few go on to a full fit
 * check (AI), so a daily search costs a handful of checks, not hundreds.
 */
import { normalize } from "./grounding";
import type { FoundAd } from "./job-sources";
import { specificTerms } from "./tailor";

export type SearchSettings = {
  keywords: string[];
  exclude: string[];
  places: string[];
  remote_ok: boolean;
  languages: string[];
};

const words = (s: string) => ` ${normalize(s)} `;
const has = (hay: string, needle: string) => {
  const n = normalize(needle);
  return !!n && hay.includes(` ${n} `);
};

export type FilterResult = { keep: boolean; why?: string };

/** Title has a keyword and no excluded word; place matches (or remote, if that's fine). */
export function passesFilters(ad: Pick<FoundAd, "title" | "location" | "remote">, s: SearchSettings): FilterResult {
  const title = words(ad.title);
  if (s.keywords.length && !s.keywords.some((k) => has(title, k))) return { keep: false, why: "title" };
  if (s.exclude.some((k) => has(title, k))) return { keep: false, why: "excluded" };
  if (s.places.length) {
    const loc = words(ad.location);
    const placeOk = s.places.some((p) => has(loc, p));
    if (!placeOk && !(s.remote_ok && ad.remote)) return { keep: false, why: "place" };
  }
  return { keep: true };
}

const STOP: Record<string, string[]> = {
  en: ["the", "and", "you", "with", "for", "our", "will", "are", "your", "experience", "team", "work"],
  de: ["und", "die", "der", "mit", "sie", "für", "wir", "ihre", "das", "eine", "oder", "bei", "erfahrung"],
  fr: ["et", "les", "des", "vous", "pour", "nous", "une", "avec", "dans", "est", "expérience", "votre"],
  it: ["e", "di", "il", "per", "con", "che", "una", "nel", "della", "sono", "esperienza", "lavoro"],
};

/** The ad's language from its most common small words. Null when there's too little text to tell. */
export function detectLanguage(text: string): string | null {
  const toks = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (toks.length < 40) return null;
  const counts = Object.fromEntries(Object.entries(STOP).map(([lang, list]) => [lang, toks.filter((t) => list.includes(t)).length]));
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n >= 5 ? best : null;
}

export function languageOk(lang: string | null, s: SearchSettings): boolean {
  return !s.languages.length || !lang || s.languages.includes(lang);
}

export type QuickScore = { score: number; matched: string[]; missing: string[] };

/**
 * How much of the ad's specific vocabulary (tools, acronyms, named skills) your material mentions.
 * Rough on purpose: it only ranks ads, the fit check decides.
 */
export function quickScore(adText: string, material: string): QuickScore {
  const hay = words(material);
  const terms = [...new Set(specificTerms(adText).map((t) => t.replace(/[.,;:]+$/, "")))].filter((t) => t.length >= 2 && !/^\d+$/.test(t)).slice(0, 60);
  if (!terms.length) return { score: 0, matched: [], missing: [] };
  const matched: string[] = [];
  const missing: string[] = [];
  for (const t of terms) (has(hay, t) ? matched : missing).push(t);
  return { score: Math.round((matched.length / terms.length) * 100) / 100, matched: matched.slice(0, 8), missing: missing.slice(0, 8) };
}

/** Same job on two boards, or reposted: same company and title. */
export const jobKey = (company: string | null | undefined, title: string | null | undefined) => `${normalize(company ?? "")}|${normalize(title ?? "")}`;

/** Which new ads get an automatic fit check: best score first, only ads with enough text, up to the day's budget. */
export function pickForChecks<T extends { score: number; text: string }>(ads: T[], budget: number, minScore = 0.2): T[] {
  if (budget <= 0) return [];
  return [...ads]
    .filter((a) => a.text.length >= 400 && a.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, budget);
}

/** The ad as the fit check reads it: the board's title, company and place first, then the text. */
export function adForCheck(a: { title: string; company: string | null; location: string | null; ad: string | null }): string {
  return [a.title, [a.company, a.location].filter(Boolean).join(" · "), "", a.ad ?? ""].join("\n").trim();
}

/**
 * One ad, whatever link you saved it with: no query (?source=LinkedIn), no language segment
 * (/en-US/), any case, no trailing slash.
 */
export function adUrlKey(u: string): string {
  try {
    const x = new URL(u);
    const path = x.pathname
      .split("/")
      .filter((p) => p && !/^[a-z]{2}(-[a-z]{2})?$/i.test(p))
      .join("/");
    return `${x.hostname.replace(/^www\./, "")}/${path}`.toLowerCase();
  } catch {
    return u.trim().toLowerCase();
  }
}

/** Same site and the same title (the words of it, without "100%" or "(f/m/d)"). */
export function titleKey(u: string, title: string | null | undefined): string {
  let host = "";
  try {
    host = new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    /* no host */
  }
  const words = normalize(title ?? "")
    .split(" ")
    .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !/^[fmwd]$/.test(w))
    .join(" ");
  return `${host}|${words}`;
}

/**
 * Role titles your own material points to: the names of your CVs (one per kind of role), the
 * "Best for" lines in your Career Master, and the titles of jobs Belegfit said to send or adjust.
 * Seniority, percentages and "(f/m/d)" are dropped; titles you already search for are left out.
 */
export function suggestRoles(cvNames: string[], bestFor: string[], goodJobTitles: string[], have: string[]): string[] {
  const clean = (t: string) =>
    t
      .replace(/\(.*?\)/g, " ")
      .replace(/\b(senior|sr|junior|jr|principal|staff)\b\.?/gi, " ")
      .replace(/\d+\s*(-\s*\d+)?\s*%/g, " ")
      .replace(/\b[fmwd]\s*\/\s*[fmwd](\s*\/\s*[fmwd])?\b/gi, " ")
      .replace(/\s+[-–|,:].*$/, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  const seen = new Set(have.map((h) => h.trim().toLowerCase()));
  const out: string[] = [];
  for (const raw of [...cvNames.filter((n) => !/linkedin|tailored/i.test(n)), ...bestFor, ...goodJobTitles]) {
    const t = clean(raw);
    if (t.length < 4 || t.split(" ").length > 4 || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.slice(0, 12);
}
