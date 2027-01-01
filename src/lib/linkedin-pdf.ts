/**
 * Reads LinkedIn's "Save to PDF" profile by layout, not by plain text order.
 *
 * That PDF has a narrow sidebar (contact, top skills, languages, publications...) and a
 * main column (name, headline, summary, experience, education). Plain text extraction
 * mixes them up and breaks every wrapped line. Here each piece of text keeps its position
 * and font size, which is enough to tell a company from a job title from a date.
 *
 * No AI, and nothing is reworded: lines are only rejoined where the PDF wrapped them.
 */

export type PdfItem = { str: string; x: number; y: number; size: number };
type Line = { page: number; col: "side" | "main"; x: number; y: number; size: number; text: string };

const SIDE_MAX_X = 200;
const FOOTER = /^Page \d+ of \d+$/;
const DATE_LINE = /^((?:[A-Z][a-z]+ )?\d{4})\s*-\s*((?:[A-Z][a-z]+ )?\d{4}|Present)\b\s*(\([^)]*\))?\s*$/;
const TOTAL = /^\(?\d+ (?:years?|months?)(?: \d+ months?)?\)?$/;
const SIDE_NAMES: Record<string, string> = {
  contact: "Contact",
  "top skills": "Skills",
  languages: "Languages",
  certifications: "Certifications",
  "honors-awards": "Awards",
  publications: "Publications",
  patents: "Patents",
};

const near = (a: number, b: number, tol = 0.2) => Math.abs(a - b) <= tol;

/** Text items on one baseline in one column become one line. */
function toLines(pages: PdfItem[][]): Line[] {
  const out: Line[] = [];
  pages.forEach((items, p) => {
    const map = new Map<string, Line>();
    for (const it of items) {
      if (!it.str) continue;
      const col = it.x < SIDE_MAX_X ? "side" : "main";
      const y = Math.round(it.y);
      const k = `${col}:${y}`;
      const l = map.get(k);
      if (l) {
        l.text += it.str;
        l.size = Math.max(l.size, it.size);
      } else if (it.str.trim()) {
        const line: Line = { page: p, col, x: it.x, y, size: Math.round(it.size * 10) / 10, text: it.str };
        map.set(k, line);
      }
    }
    const lines = [...map.values()]
      .map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() }))
      .filter((l) => l.text && !FOOTER.test(l.text));
    // Sidebar first, then main; top to bottom (PDF y grows upwards).
    lines.sort((a, b) => (a.col === b.col ? b.y - a.y : a.col === "side" ? -1 : 1));
    out.push(...lines);
  });
  return out;
}

/** Rejoins a line the PDF wrapped. A break after a hyphen (end-|to-end) gets no space. */
function joinWrapped(a: string, b: string): string {
  if (/[\p{L}]-$/u.test(a)) return a + b;
  // An email address or link broken mid-word (name@gmail.co|m).
  if (!/\s/.test(a) && /[@/]|www\./.test(a) && !/\s/.test(b)) return a + b;
  return `${a} ${b}`;
}

/** Groups wrapped lines back into paragraphs. */
function paragraphs(lines: Line[], maxGap: (l: Line) => number): Line[] {
  const out: Line[] = [];
  for (const l of lines) {
    const prev = out[out.length - 1];
    const sameBlock =
      prev &&
      prev.page === l.page &&
      prev.col === l.col &&
      near(prev.size, l.size) &&
      prev.y - l.y > 0 &&
      prev.y - l.y <= maxGap(l) &&
      !/^[•▪●◦-]\s/.test(l.text);
    if (sameBlock) {
      prev.text = joinWrapped(prev.text, l.text);
      prev.y = l.y;
    } else out.push({ ...l });
  }
  return out;
}

export function linkedInPdfToText(pages: PdfItem[][]): string | null {
  const all = toLines(pages);
  const main = all.filter((l) => l.col === "main");
  const side = all.filter((l) => l.col === "side");
  if (!main.length || !side.length) return null;

  // It's LinkedIn's layout if the biggest text is the name on page 1 and the sidebar links to linkedin.com.
  const nameLine = main.filter((l) => l.page === 0).reduce((a, b) => (b.size > a.size ? b : a));
  const headingSize = Math.max(...main.filter((l) => l !== nameLine).map((l) => l.size));
  const sideText = side.map((l) => l.text).join(" ");
  if (nameLine.size < 18 || headingSize < 14 || !/linkedin\.com/i.test(sideText.replace(/\s/g, ""))) return null;

  const out: string[] = [nameLine.text];

  // ---- Sidebar: headings are its biggest size; items may wrap (tight line gap).
  const sideHead = Math.max(...side.map((l) => l.size));
  const sideParas = paragraphs(
    side.filter((l) => !near(l.size, sideHead)),
    (l) => l.size * 1.4,
  );
  const sideSections: { title: string; items: string[] }[] = [];
  for (const l of side) {
    if (near(l.size, sideHead)) sideSections.push({ title: l.text, items: [] });
  }
  {
    // Assign each sidebar paragraph to the heading above it.
    const heads = side.filter((l) => near(l.size, sideHead));
    for (const p of sideParas) {
      const h = [...heads].reverse().find((hh) => hh.page < p.page || (hh.page === p.page && hh.y > p.y));
      const sec = h ? sideSections[heads.indexOf(h)] : undefined;
      if (sec) sec.items.push(p.text);
    }
  }

  // ---- Main column, in reading order after the name.
  const body = main.slice(main.indexOf(nameLine) + 1);
  const firstHead = body.findIndex((l) => near(l.size, headingSize));
  // Headline (may wrap), then location on the last line.
  const headerLines = body.slice(0, firstHead === -1 ? body.length : firstHead);
  const location = headerLines.length > 1 ? headerLines[headerLines.length - 1] : null;
  paragraphs(location ? headerLines.slice(0, -1) : headerLines, (l) => l.size * 1.4).forEach((l) => out.push(l.text));
  if (location) out.push(location.text);

  const contact = sideSections.find((s) => s.title.toLowerCase() === "contact");
  for (const c of contact?.items ?? []) out.push(c.replace(/\s*\((?:LinkedIn|Portfolio|Company|Personal|Blog|Other)\)$/i, ""));

  let section = "";
  let i = firstHead;
  // Body text wraps with a gap of about 1.7× its size; paragraphs are further apart.
  const bodyParas = (ls: Line[]) => paragraphs(ls, (l) => l.size * 1.9);
  let company = "";
  let pending: string[] = [];

  const flush = () => {
    if (pending.length) out.push(...pending);
    pending = [];
  };

  while (i !== -1 && i < body.length) {
    const l = body[i];
    if (near(l.size, headingSize)) {
      flush();
      section = l.text.toLowerCase();
      out.push("", l.text);
      i++;
      continue;
    }
    if (section === "experience") {
      // Sizes: company > job title > details. A company with several roles lists its total time once.
      const sizes = [...new Set(body.filter((b) => !near(b.size, headingSize)).map((b) => b.size))].sort((a, b) => b - a);
      const [companySize, titleSize] = sizes;
      if (near(l.size, companySize)) {
        flush();
        company = l.text;
        i++;
        if (body[i] && TOTAL.test(body[i].text)) i++;
        continue;
      }
      if (near(l.size, titleSize)) {
        flush();
        const title = l.text;
        i++;
        let dates = "";
        let place = "";
        const dm = body[i]?.text.match(DATE_LINE);
        if (dm) {
          dates = `${dm[1]} - ${dm[2]}`;
          i++;
          const next = body[i];
          // The place: short, no full stop, and not the start of a description.
          if (next && near(next.size, body[i - 1].size) && next.text.length <= 60 && !/[.:;]$/.test(next.text) && next.y < body[i - 1].y && body[i - 1].y - next.y < next.size * 1.7) {
            place = next.text;
            i++;
          }
        }
        out.push(title, [company, place, dates].filter(Boolean).join(" · "));
        // Description: everything until the next title, company or heading.
        const start = i;
        while (i < body.length && body[i].size < titleSize - 0.2) i++;
        pending = bodyParas(body.slice(start, i)).map((p) => `- ${p.text.replace(/^[•▪●◦]\s*/, "")}`);
        continue;
      }
    }
    if (section === "education") {
      const sizes = [...new Set(body.filter((b) => !near(b.size, headingSize)).map((b) => b.size))].sort((a, b) => b - a);
      if (near(l.size, sizes[0])) {
        flush();
        const school = l.text;
        i++;
        const degreeLines: string[] = [];
        while (i < body.length && body[i].size < sizes[0] - 0.2 && !near(body[i].size, headingSize)) {
          degreeLines.push(body[i].text);
          i++;
        }
        const degree = degreeLines.join(" ");
        // With dates LinkedIn writes "Degree · (2010 - 2012)".
        const dm = degree.match(/\s*·?\s*\(((?:[A-Z][a-z]+ )?\d{4}\s*-\s*(?:(?:[A-Z][a-z]+ )?\d{4}|Present))\)\s*$/);
        if (dm) out.push(degree.slice(0, dm.index).trim() || school, `${school} · ${dm[1]}`);
        else if (degree) out.push(`${degree} · ${school}`);
        else out.push(school);
        continue;
      }
    }
    if (section === "experience" || section === "education") {
      // A line we don't recognise there: keep it as it is.
      out.push(l.text);
      i++;
      continue;
    }
    // Anything else (summary, projects, ...): rejoined paragraphs.
    const start = i;
    while (i < body.length && !near(body[i].size, headingSize)) i++;
    out.push(...bodyParas(body.slice(start, i)).map((p) => p.text));
  }
  flush();

  for (const s of sideSections) {
    const key = s.title.toLowerCase();
    if (key === "contact" || !s.items.length) continue;
    out.push("", SIDE_NAMES[key] ?? s.title, ...s.items);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
