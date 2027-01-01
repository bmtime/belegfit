import { numberCv, type CvLine } from "./grounding";

/**
 * Turns plain CV text into a profile-style structure for display.
 * Pure rules, no AI: every piece shown is one of the user's own lines,
 * keeping its line number so it matches what fit reports cite.
 */
export type Item = { n: number; text: string };
export type Entry = { title: Item | null; subtitle: Item | null; dates: string | null; bullets: Item[] };
export type Section = { title: string; n: number; kind: "entries" | "chips" | "text"; entries: Entry[]; items: Item[] };
export type CvProfile = { name: Item | null; headline: Item | null; contact: Item[]; summary: Item[]; sections: Section[] };

const HEADINGS =
  /^(summary|profile|about( me)?|professional summary|experience|work experience|professional experience|employment( history)?|career|education|academic background|skills|key skills|technical skills|core competencies|competencies|tools|languages|certifications?|certificates|courses|training|projects|selected projects|publications|awards|honou?rs|volunteering|volunteer experience|interests|hobbies|references|contact|personal details|berufserfahrung|erfahrung|ausbildung|bildung|weiterbildung|kenntnisse|fähigkeiten|kompetenzen|sprachen|sprachkenntnisse|zertifikate|projekte|profil|über mich|expérience( professionnelle)?|formation|compétences|langues|projets|profil|top skills)$/i;
const CHIP_SECTIONS = /skill|competenc|tools|languages|sprach|kenntnisse|fähigkeit|kompetenz|compétence|langue|interests|hobbies|certif|zertifikat/i;

const MONTH = "(?:jan(?:uary|uar)?|feb(?:ruary|ruar)?|m[aä]r(?:ch|z)?|apr(?:il)?|ma[iy]|june?|juni|july?|juli|aug(?:ust)?|sep(?:t(?:ember)?)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?|janv\\.?|févr\\.?|mars|avr\\.?|juin|juil\\.?|août|déc\\.?)\\.?";
const POINT = `(?:${MONTH}\\s+)?(?:\\d{1,2}[./])?(?:19|20)\\d{2}`;
const NOW = "(?:present|current|now|today|heute|aktuell|jetzt|bis heute|à ce jour|aujourd'hui|actuel)";
const RANGE = new RegExp(`(${POINT})\\s*(?:[-–—]|to|bis|à)\\s*(${POINT}|${NOW})|(?:since|seit|depuis)\\s+(${POINT})`, "i");
const SINGLE_YEAR = new RegExp(`^\\(?(${POINT})\\)?$`, "i");
const BULLET = /^[-•*▪◦●·‣–]\s*/;
const CONTACT = /@|https?:\/\/|www\.|linkedin\.com|github\.com|^\+?\d[\d\s/().-]{7,}$|\b\d{4}\s+[A-ZÄÖÜ][a-zäöü]+/;

export function cleanText(t: string) {
  return t.replace(BULLET, "").trim();
}

function isCaps(t: string): boolean {
  const letters = t.replace(/[^\p{L}]/gu, "");
  return letters.length >= 4 && letters === letters.toUpperCase();
}

let capsOnly = false;

function isHeading(l: CvLine): boolean {
  const t = l.text.replace(/[:：]\s*$/, "").trim();
  // A CV with headings in capitals (PROFILE, EXPERIENCE) uses "Technical Skills" as a group, not a heading.
  if (capsOnly && !isCaps(t)) return false;
  if (HEADINGS.test(t)) return true;
  const letters = t.replace(/[^\p{L}]/gu, "");
  return letters.length >= 4 && t.length <= 40 && t.split(/\s+/).length <= 4 && letters === letters.toUpperCase() && !/\d/.test(t);
}

function dateOf(text: string): string | null {
  const m = text.match(RANGE);
  if (m) return m[0].trim();
  const s = text.trim().match(SINGLE_YEAR);
  return s ? s[1] : null;
}

const isBullet = (l: CvLine) => BULLET.test(l.text) || l.text.length > 110;

export function structureCv(text: string): CvProfile {
  const lines = numberCv(text);
  capsOnly = false;
  capsOnly = lines.filter((l) => l.text.length <= 40 && isCaps(l.text) && HEADINGS.test(l.text.replace(/[:：]\s*$/, "").trim())).length >= 2;
  const firstHeading = lines.findIndex(isHeading);
  const head = firstHeading === -1 ? lines.slice(0, Math.min(lines.length, 3)) : lines.slice(0, firstHeading);
  const body = firstHeading === -1 ? lines.slice(head.length) : lines.slice(firstHeading);

  const profile: CvProfile = { name: null, headline: null, contact: [], summary: [], sections: [] };
  for (const l of head) {
    const item = { n: l.n, text: cleanText(l.text) };
    if (CONTACT.test(l.text) && (l.text.length < 120 || /@/.test(l.text))) profile.contact.push(item);
    else if (!profile.name && l.text.length <= 60) profile.name = item;
    else if (!profile.headline && l.text.length <= 140) profile.headline = item;
    else profile.summary.push(item);
  }

  let section: Section | null = firstHeading === -1 ? newSection("Profile", 0) : null;
  if (section) profile.sections.push(section);
  for (let i = 0; i < body.length; i++) {
    const l = body[i];
    if (isHeading(l)) {
      section = newSection(l.text.replace(/[:：]\s*$/, "").trim(), l.n);
      profile.sections.push(section);
      continue;
    }
    if (!section) continue;
    const item = { n: l.n, text: cleanText(l.text) };
    const dates = dateOf(l.text);
    const next = body[i + 1];

    if (dates) {
      const rest = cleanText(
        l.text
          .replace(dates, "")
          .replace(/\(\s*\)/g, "")
          .replace(/^[\s,|·•–—-]+|[\s,|·•–—-]+$/g, "")
          .replace(/\s*\(\s*$/, ""),
      );
      const last = section.entries[section.entries.length - 1];
      // A title line just before this one, with no dates and no points yet, belongs to this entry.
      if (last && !last.dates && last.bullets.length === 0 && last.title) {
        last.dates = dates;
        if (rest) last.subtitle = { n: l.n, text: rest };
      } else {
        section.entries.push({ title: rest ? { n: l.n, text: rest } : null, subtitle: null, dates, bullets: [] });
      }
      section.kind = "entries";
      continue;
    }
    // A short line followed by a dated line starts a new entry (e.g. job title, then company and dates).
    if (!isBullet(l) && l.text.length <= 90 && next && !isHeading(next) && dateOf(next.text)) {
      section.entries.push({ title: item, subtitle: null, dates: null, bullets: [] });
      continue;
    }
    // "Earlier Career" after a job's points, followed by a sentence, is a block of its own, not another point.
    const prev = section.entries[section.entries.length - 1];
    if (prev && prev.bullets.length && !isBullet(l) && l.text.length <= 40 && !/[.,;:!?|]/.test(l.text) && l.text.trim().split(/\s+/).length <= 5 && /^[A-Z]/.test(l.text.trim()) && next && !isHeading(next) && next.text.length > 40) {
      section.entries.push({ title: item, subtitle: null, dates: null, bullets: [] });
      continue;
    }
    const last = section.entries[section.entries.length - 1];
    if (last && last.dates && !last.subtitle && !isBullet(l) && l.text.length <= 70 && last.bullets.length === 0 && !/[.!?]$/.test(l.text)) {
      last.subtitle = item; // e.g. "Company, City" under "Title · dates"
    } else if (last) {
      last.bullets.push(item);
    } else {
      section.items.push(item);
    }
  }

  for (const s of profile.sections) {
    if (s.entries.length === 0) s.kind = CHIP_SECTIONS.test(s.title) && s.items.every((it) => it.text.length <= 80) ? "chips" : "text";
  }
  return profile;
}

function newSection(title: string, n: number): Section {
  return { title, n, kind: "text", entries: [], items: [] };
}

/** Splits a skills line like "Python, React · SQL | Docker" into chips. */
export function chipsOf(text: string): string[] {
  const parts = text.split(/\s*[,;|•·]\s*/).map((p) => p.trim()).filter(Boolean);
  return parts.length > 1 ? parts : [text];
}
