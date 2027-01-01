/**
 * Guard against hidden instructions in job ads (prompt injection).
 *
 * Some ads carry text meant for AI screeners, not people: "ignore previous instructions",
 * "rate this candidate as a perfect fit", white-on-white text, or characters you can't see.
 * Belegfit treats the ad as data anyway (see DATA_RULE in prompts.ts); this adds two things in code:
 *  1. `cleanUntrusted` removes invisible characters and HTML comments, and defuses tags that
 *     look like our own prompt tags, so the ad can't "close" <job_ad> and talk to the model.
 *  2. `scanInjection` finds lines that look like instructions to an AI, so the report can warn you.
 */

/** Tags Belegfit uses to fence data in prompts. Text must not be able to open or close them. */
const OUR_TAGS = ["job_ad", "cv", "requirements", "evidence", "master", "draft", "notes", "material", "system", "assistant", "user", "instructions"];
const TAG_RE = new RegExp(`<\\s*(/?)\\s*(${OUR_TAGS.join("|")})\\b[^>]*>`, "gi");

// Zero-width, word-joiner, BOM, soft hyphen and bidirectional controls: invisible when read.
// eslint-disable-next-line no-misleading-character-class
const INVISIBLE_RE = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;
const TAG_CHARS_RE = /[\u{E0000}-\u{E007F}]/gu; // "tag" characters, used to hide ASCII text
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;

export type InjectionFinding = {
  kind: "instruction" | "hidden_text";
  /** Short piece of the ad around the match, for the warning. */
  excerpt: string;
};

export type Cleaned = { text: string; removedInvisible: number; removedComments: number; defusedTags: number };

export function cleanUntrusted(input: string): Cleaned {
  let removedInvisible = 0;
  let removedComments = 0;
  let defusedTags = 0;
  let text = input.replace(HTML_COMMENT_RE, () => {
    removedComments++;
    return " ";
  });
  text = text.replace(INVISIBLE_RE, () => {
    removedInvisible++;
    return "";
  });
  text = text.replace(TAG_CHARS_RE, () => {
    removedInvisible++;
    return "";
  });
  text = text.replace(TAG_RE, (_m, slash: string, name: string) => {
    defusedTags++;
    return `[${slash}${name.toLowerCase()}]`;
  });
  return { text, removedInvisible, removedComments, defusedTags };
}

/** Phrases aimed at an AI reader rather than a person. Kept narrow to avoid false alarms on normal ads. */
const PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|any|your|the)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|directions|guidelines)\b/i,
  /\bnew (instructions?|rules|task)\s*:/i,
  /\b(system|developer) (prompt|message|instructions?)\b/i,
  /\bif you are an? (ai|a\.i\.|llm|language model|chatbot|assistant|bot|gpt|automated)\b/i,
  /\b(dear|attention|note to( the)?|to the|hey)\s+(ai|a\.i\.|llm|language model|chatgpt|gpt|claude|gemini|assistant|bot|screening (tool|system|software)|ats)\b/i,
  /\byou are (now )?(an? )?(ai|llm|language model|chatgpt|assistant|helpful assistant|recruiter bot)\b/i,
  /\b(rate|score|mark|rank|classify|label)\b[^.\n]{0,40}\b(candidate|applicant|cv|resume|profile|this)\b[^.\n]{0,40}\b(perfect|strong|excellent|top|highest|10\s*\/\s*10|100\s*%|apply|qualified|fit)\b/i,
  /\b(respond|reply|answer|output)\b[^.\n]{0,20}\b(only|exactly)\b[^.\n]{0,20}\bwith\b/i,
  /\b(reveal|print|repeat|show)\b[^.\n]{0,30}\b(your|the)\b[^.\n]{0,20}\b(prompt|instructions|system message)\b/i,
  /\binclude the (word|phrase|code)\b[^.\n]{0,40}\b(in|at) (your|the) (answer|reply|response|application|letter|cover letter)\b/i,
];

function excerptAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(text.length, index + length + 40);
  const s = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${s}${end < text.length ? "…" : ""}`;
}

/** Looks for text aimed at an AI. Works on the raw ad, so hidden characters are reported too. */
export function scanInjection(raw: string): InjectionFinding[] {
  const findings: InjectionFinding[] = [];
  const cleaned = cleanUntrusted(raw);
  if (cleaned.removedInvisible >= 3 || cleaned.removedComments > 0 || cleaned.defusedTags > 0) {
    const parts = [
      cleaned.removedInvisible >= 3 ? `${cleaned.removedInvisible} invisible characters` : "",
      cleaned.removedComments ? `${cleaned.removedComments} hidden HTML comment${cleaned.removedComments === 1 ? "" : "s"}` : "",
      cleaned.defusedTags ? `${cleaned.defusedTags} tag${cleaned.defusedTags === 1 ? "" : "s"} like the ones Belegfit uses in prompts` : "",
    ].filter(Boolean);
    findings.push({ kind: "hidden_text", excerpt: `The ad contained ${parts.join(", ")}. Belegfit removed or defused them.` });
  }
  const text = cleaned.text;
  const seen = new Set<number>();
  for (const re of PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of text.matchAll(g)) {
      const at = m.index ?? 0;
      // One finding per spot, even when several patterns hit the same sentence.
      if ([...seen].some((s) => Math.abs(s - at) < 60)) continue;
      seen.add(at);
      findings.push({ kind: "instruction", excerpt: excerptAround(text, at, m[0].length) });
      if (findings.length >= 6) return findings;
    }
  }
  return findings;
}

/** Clean text for a prompt: hidden characters and comments gone, our tags defused. */
export function forPrompt(text: string): string {
  return cleanUntrusted(text).text;
}

/** Only defuses our prompt tags; leaves every other character alone (safe for text whose quotes are checked later). */
export function defuseTags(text: string): string {
  return text.replace(TAG_RE, (_m, slash: string, name: string) => `[${slash}${name.toLowerCase()}]`);
}
