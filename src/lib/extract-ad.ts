/**
 * Turns a job page's HTML into plain ad text.
 * Most job sites embed a schema.org JobPosting in JSON-LD, which is far
 * cleaner than the page text, so that is tried first.
 */
export type ExtractedAd = { text: string; source: "jobposting" | "page"; title?: string };

export function extractAd(html: string): ExtractedAd | null {
  const posting = findJobPosting(html);
  if (posting) {
    const parts = [
      str(posting.title),
      [str(org(posting.hiringOrganization)), location(posting.jobLocation)].filter(Boolean).join(", "),
      str(posting.employmentType),
      htmlToText(str(posting.description)),
      htmlToText(str(posting.qualifications)),
      htmlToText(str(posting.responsibilities)),
    ].filter((p) => p && p.trim());
    const text = parts.join("\n\n").trim();
    if (text.length > 200) return { text, source: "jobposting", title: str(posting.title) || undefined };
  }
  const body = htmlToText(stripNoise(html));
  if (body.length < 200) return null;
  return { text: body.slice(0, 20_000), source: "page" };
}

type Obj = Record<string, unknown>;

function findJobPosting(html: string): Obj | null {
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1].trim());
    } catch {
      continue;
    }
    const found = walk(data);
    if (found) return found;
  }
  return null;
}

function walk(v: unknown): Obj | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const f = walk(x);
      if (f) return f;
    }
    return null;
  }
  if (v && typeof v === "object") {
    const o = v as Obj;
    const t = o["@type"];
    if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) return o;
    if (o["@graph"]) return walk(o["@graph"]);
  }
  return null;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const org = (v: unknown): string => (v && typeof v === "object" ? str((v as Obj).name) : str(v));
function location(v: unknown): string {
  const first = Array.isArray(v) ? v[0] : v;
  if (!first || typeof first !== "object") return "";
  const a = (first as Obj).address;
  if (a && typeof a === "object") {
    const ad = a as Obj;
    return [str(ad.addressLocality), str(ad.addressRegion), str(ad.addressCountry)].filter(Boolean).join(", ");
  }
  return "";
}

function stripNoise(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

const TAG = /<\/?(p|br|li|ul|ol|div|b|strong|em|i|u|span|h[1-6]|table|tr|td|section|article)\b[^>]*>/i;
const ENCODED_TAG = /&lt;\/?(p|br|li|ul|ol|div|b|strong|em|i|u|span|h[1-6])\b/i;

/**
 * Cleans ad text that still holds HTML, as many job sites send their description
 * as HTML, sometimes with the tags encoded (&lt;p&gt;). Plain text is left alone.
 */
export function cleanAdText(s: string): string {
  if (!TAG.test(s) && !ENCODED_TAG.test(s)) return s;
  return htmlToText(s);
}

/** Block-level tags become line breaks, list items become bullets, entities are decoded. */
export function htmlToText(html: string): string {
  // Encoded tags (&lt;p&gt;) would survive tag stripping, so decode those first.
  if (ENCODED_TAG.test(html)) html = decodeEntities(html);
  return decodeEntities(
    html
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<(br|\/p|\/div|\/h[1-6]|\/ul|\/ol|\/tr|\/section|\/article)[^>]*>/gi, "\n")
      .replace(/<(p|div|h[1-6]|ul|ol|tr|section|article)\b[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n\s*[•·▪]\s*/g, "\n- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", bull: "•", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç" };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return named[e] ?? m;
  });
}

/** Finds the first http(s) link in shared text (Android often puts the link inside the text). */
export function findUrl(s: string | null | undefined): string | null {
  const m = (s ?? "").match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0].replace(/[),.;]+$/, "") : null;
}
