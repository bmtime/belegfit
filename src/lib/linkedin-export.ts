/**
 * Turns LinkedIn's own data export (Settings → Data privacy → Get a copy of your data)
 * into CV text. Runs in the browser: only the profile files are read, and the rest of
 * the export (messages, connections, ...) never leaves the device.
 *
 * Fields are copied as LinkedIn stores them; nothing is rewritten.
 */
import { unzipSync, strFromU8 } from "fflate";

export type ExportFiles = Record<string, string>;
export type ImportResult = { text: string; name: string; found: Record<string, number>; missing: string[] };

/** The files we use, keyed by a normalized name. Everything else in the zip is skipped. */
const WANTED = ["profile", "positions", "education", "skills", "languages", "certifications", "projects", "honors", "publications", "volunteering", "courses"] as const;
type Wanted = (typeof WANTED)[number];

const key = (path: string) => path.split("/").pop()!.toLowerCase().replace(/\.csv$/, "").replace(/[\s_-]+/g, "");

function wantedKey(path: string): Wanted | null {
  const k = key(path);
  if (k === "volunteeringexperiences" || k === "volunteer") return "volunteering";
  return (WANTED as readonly string[]).includes(k) ? (k as Wanted) : null;
}

export function readExportZip(bytes: Uint8Array): ExportFiles {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => !!wantedKey(f.name) && f.originalSize < 5_000_000 });
  } catch {
    throw new Error("This doesn't look like a .zip file. Upload the file LinkedIn emailed you, without unzipping it.");
  }
  const out: ExportFiles = {};
  for (const [path, data] of Object.entries(files)) {
    const k = wantedKey(path);
    if (k) out[k] = strFromU8(data).replace(/^\uFEFF/, "");
  }
  return out;
}

/** RFC 4180 CSV: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** Rows as objects. Some export files start with a "Notes:" block, so the header is found by a known column. */
export function records(csv: string | undefined, mustHave: string): Record<string, string>[] {
  if (!csv) return [];
  const rows = parseCsv(csv);
  const h = rows.findIndex((r) => r.some((c) => c.trim().toLowerCase() === mustHave.toLowerCase()));
  if (h === -1) return [];
  const head = rows[h].map((c) => c.trim());
  return rows
    .slice(h + 1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(head.map((name, i) => [name, (r[i] ?? "").trim()])));
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function sortKey(d: string): number {
  const y = Number(d.match(/(19|20)\d{2}/)?.[0] ?? 0);
  const m = MONTHS.indexOf(d.slice(0, 3).toLowerCase());
  return y * 12 + (m >= 0 ? m : 0);
}

function range(start: string, end: string, open = true): string {
  if (!start && !end) return "";
  if (!end) return open ? `${start} – Present` : start;
  if (!start || start === end) return end;
  return `${start} – ${end}`;
}

/** A description as one point per line, keeping LinkedIn's wording. */
function points(s: string): string[] {
  return s
    .split(/\r?\n|(?:^|\s)[•▪●◦]\s+/)
    .map((l) => l.replace(/^[-–*•▪●◦]\s*/, "").trim())
    .filter(Boolean)
    .map((l) => `- ${l}`);
}

const join = (...parts: string[]) => parts.filter(Boolean).join(" · ");

/** Short items on lines of at most ~80 characters, so the profile view shows them as chips. */
function chipLines(items: string[]): string[] {
  const out: string[] = [];
  let cur = "";
  for (const it of items) {
    if (cur && (cur + ", " + it).length > 80) {
      out.push(cur);
      cur = it;
    } else cur = cur ? `${cur}, ${it}` : it;
  }
  if (cur) out.push(cur);
  return out;
}

export function buildCvFromExport(files: ExportFiles): ImportResult {
  const found: Record<string, number> = {};
  const lines: string[] = [];
  const section = (title: string, body: string[]) => {
    if (!body.length) return;
    lines.push("", title, ...body);
  };

  // Profile: name, headline, location, summary. Address, birth date and similar fields are left out.
  const p = records(files.profile, "First Name")[0];
  const name = p ? [p["First Name"], p["Last Name"]].filter(Boolean).join(" ") : "";
  if (p) {
    found.profile = 1;
    if (name) lines.push(name);
    if (p.Headline) lines.push(p.Headline);
    const where = p["Geo Location"] || p.Location || "";
    if (where) lines.push(where);
    if (p.Summary) section("Summary", p.Summary.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  }

  const pos = records(files.positions, "Company Name").sort((a, b) => sortKey(b["Started On"]) - sortKey(a["Started On"]));
  found.positions = pos.length;
  section(
    "Experience",
    pos.flatMap((r) => [
      r.Title || r["Company Name"],
      join(r.Title ? r["Company Name"] : "", r.Location, range(r["Started On"], r["Finished On"])),
      ...points(r.Description ?? ""),
    ]),
  );

  const edu = records(files.education, "School Name").sort((a, b) => sortKey(b["Start Date"]) - sortKey(a["Start Date"]));
  found.education = edu.length;
  section(
    "Education",
    edu.flatMap((r) => [
      r["Degree Name"] || r["School Name"],
      join(r["Degree Name"] ? r["School Name"] : "", range(r["Start Date"], r["End Date"], false)),
      ...points(r.Notes ?? ""),
      ...(r.Activities ? [`- Activities: ${r.Activities}`] : []),
    ]),
  );

  const cert = records(files.certifications, "Name");
  found.certifications = cert.length;
  section(
    "Certifications",
    cert.map((r) => {
      const by = [r.Authority, r["Started On"]].filter(Boolean).join(", ");
      return by ? `${r.Name} (${by})` : r.Name;
    }),
  );

  const proj = records(files.projects, "Title");
  found.projects = proj.length;
  section(
    "Projects",
    proj.flatMap((r) => [r.Title, join(range(r["Started On"], r["Finished On"], false)) || "", ...points(r.Description ?? "")].filter(Boolean)),
  );

  const pubs = records(files.publications, "Name");
  found.publications = pubs.length;
  section("Publications", pubs.flatMap((r) => [join(r.Name, r.Publisher, r["Published On"]), ...points(r.Description ?? "")]));

  const vol = records(files.volunteering, "Company Name");
  found.volunteering = vol.length;
  section(
    "Volunteering",
    vol.flatMap((r) => [r.Role || r["Company Name"], join(r.Role ? r["Company Name"] : "", r.Cause, range(r["Started On"], r["Finished On"])), ...points(r.Description ?? "")]),
  );

  const hon = records(files.honors, "Title");
  found.honors = hon.length;
  section("Awards", hon.flatMap((r) => [join(r.Title, r["Issued On"]), ...points(r.Description ?? "")]));

  const courses = records(files.courses, "Name");
  found.courses = courses.length;
  section("Courses", chipLines(courses.map((r) => r.Name).filter(Boolean)));

  const skills = records(files.skills, "Name");
  found.skills = skills.length;
  section("Skills", chipLines(skills.map((r) => r.Name).filter(Boolean)));

  const langs = records(files.languages, "Name");
  found.languages = langs.length;
  section("Languages", langs.map((r) => (r.Proficiency ? `${r.Name} (${r.Proficiency})` : r.Name)));

  const missing = (["profile", "positions", "education", "skills"] as const).filter((k) => !found[k]);
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!pos.length && !edu.length && !p) {
    throw new Error("No profile files found in this zip. Make sure it's the LinkedIn data export (it contains Positions.csv and Profile.csv).");
  }
  if (!pos.length && !edu.length) {
    throw new Error(
      "This export only has your basic profile (name, headline, summary), no jobs or education. On LinkedIn, request the “larger data archive” instead, then import that zip.",
    );
  }
  return { text, name, found, missing };
}

export function importLinkedInZip(bytes: Uint8Array): ImportResult {
  return buildCvFromExport(readExportZip(bytes));
}
