/**
 * Checks for text that Belegfit writes about you (a tailored CV, draft bullets): every
 * specific term in it, meaning numbers, tools, names and acronyms, must appear somewhere in
 * your own material (Career Master or one of your CVs). Pure code, so it can run anywhere.
 */
import { normalize } from "./grounding";

const COMMON = new Set(
  "I A An The And Or For With To Of In On At By As From Into Over Under Via Per Led Built Owned Developed Designed Delivered Ran Worked Wrote Created Organized Organised Trained Advised Reviewed Set Defined Shaped Coordinated Partnered Prepared Acted Conducted Contributed Collaborated Drove Managed Supported Improved Reduced Cut Moved Took Turned Works Has Hands Strong Track Full End Digital Product Products Technical Senior Lead Engineer Engineering Specialist Consultant Developer Profile Summary Experience Education Languages Skills Competencies Core Professional Earlier Career References Available Upon Request Present Switzerland Thailand January February March April May June July August September October November December Jan Feb Mar Apr Jun Jul Aug Sep Sept Oct Nov Dec".split(
    " ",
  ),
);

/** The specific terms in a text: anything with a digit, acronyms, tech names (Node.js, C#), and capitalised words mid-sentence. */
export function specificTerms(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split(/\n/)) {
    // Headings in capitals and contact lines are layout, not claims.
    const letters = line.replace(/[^\p{L}]/gu, "");
    if (letters.length >= 4 && letters === letters.toUpperCase()) continue;
    if (/@|https?:\/\/|www\.|\+\d{2}\s?\d/.test(line)) continue;
    const sentences = line.split(/(?<=[.!?;:])\s+|\s+[-–|·]\s+/);
    for (const s of sentences) {
      const words = s.match(/[\p{L}\p{N}][\p{L}\p{N}+#./&'-]*/gu) ?? [];
      words.forEach((raw, i) => {
        const w = raw.replace(/[.'-]+$/, "");
        if (w.length < 2 && !/\d/.test(w)) return;
        const hasDigit = /\d/.test(w);
        const upper = (w.match(/\p{Lu}/gu) ?? []).length;
        const tech = /[+#]|\.\p{L}/u.test(w);
        const capMid = i > 0 && /^\p{Lu}/u.test(w);
        if ((hasDigit || upper >= 2 || tech || capMid) && !COMMON.has(w)) out.add(w);
      });
    }
  }
  return [...out];
}

/** Terms in `text` that none of your sources mention. Word endings are compared loosely (API/APIs). */
export function unsupportedTerms(text: string, sources: string[]): string[] {
  const hay = ` ${normalize(sources.join("\n"))} `;
  const words = [...new Set(hay.trim().split(" "))];
  const found = (t: string) => {
    const n = normalize(t);
    // Whole words only: "40" must not match inside "404".
    if (!n || hay.includes(` ${n} `)) return true;
    if (/^\d+$/.test(n)) return false;
    // "APIs" vs "API", "models" vs "model"
    const stem = n.replace(/(es|s)$/, "");
    return stem.length >= 3 && words.some((w) => w.startsWith(stem));
  };
  // "GenAI/LLM" is fine when each part is in your material.
  return specificTerms(text).filter((t) => !(found(t) || (/[/&]/.test(t) && t.split(/[/&]/).filter(Boolean).every(found))));
}
