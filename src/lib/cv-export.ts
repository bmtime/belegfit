/**
 * Turns CV text into a document you can send: Word (.docx) or a print-ready page for PDF,
 * in one of a few templates. Only layout changes: every word comes from the CV text as it is.
 */
import { cleanText, structureCv } from "./cv-structure";

export type TemplateId = "classic" | "modern" | "compact" | "two-column";
export const TEMPLATES: { id: TemplateId; label: string; hint: string }[] = [
  { id: "modern", label: "Modern", hint: "Clean sans-serif, blue headings" },
  { id: "two-column", label: "Two columns", hint: "Sidebar with contact, skills, education and languages" },
  { id: "classic", label: "Classic", hint: "Serif, centred name, ruled headings" },
  { id: "compact", label: "Compact", hint: "Smaller type and spacing, fits more on two pages" },
];

export type DocRole = { title: string; dates: string; bullets: string[] };
/** `roles` is set when several titles at one employer are shown as one group (title is then the employer). */
export type DocEntry = { title: string; subtitle: string; dates: string; bullets: string[]; roles?: DocRole[] };
export type DocSection = { title: string; entries: DocEntry[]; groups: { label: string; text: string }[]; lines: string[]; chips: string[] };
export type CvDoc = { name: string; headline: string; contact: string[]; summary: string[]; sections: DocSection[] };

const titleCase = (s: string) => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);

export function toDoc(text: string): CvDoc {
  const p = structureCv(text);
  const doc: CvDoc = {
    name: p.name?.text ?? "",
    headline: p.headline?.text ?? "",
    contact: p.contact.map((c) => c.text.replace(/\s{2,}/g, " ")),
    summary: p.summary.map((s) => s.text),
    sections: [],
  };
  for (const s of p.sections) {
    const sec: DocSection = { title: titleCase(s.title), entries: [], groups: [], lines: [], chips: [] };
    if (s.kind === "entries") {
      sec.entries = s.entries.map((e) => ({
        title: e.title?.text ?? "",
        subtitle: e.subtitle?.text ?? "",
        dates: e.dates ?? "",
        bullets: e.bullets.map((b) => cleanText(b.text)),
      }));
      sec.entries = groupRoles(sec.entries);
    } else {
      // "Product & Delivery" followed by "Backlog management, user stories, ..." is one group.
      const items = s.items.map((i) => cleanText(i.text));
      const rest: string[] = [];
      for (let i = 0; i < items.length; i++) {
        const a = items[i];
        const b = items[i + 1];
        if (b && a.length <= 40 && !/[,.;]/.test(a) && /,/.test(b)) {
          sec.groups.push({ label: a, text: b });
          i++;
        } else rest.push(a);
      }
      if (s.kind === "chips" && !sec.groups.length) sec.chips = rest;
      else sec.lines = rest;
    }
    doc.sections.push(sec);
  }
  return doc;
}

/**
 * "Nestlé Research | Switzerland" with the first title as its subtitle, followed by more titles with
 * dates and no subtitle of their own, is one employer with several roles. Showing them as a group
 * keeps bullets from looking as if they belong only to the title just above them.
 */
export function groupRoles(entries: DocEntry[]): DocEntry[] {
  const out: DocEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const a = entries[i];
    const more: DocEntry[] = [];
    while (a.subtitle && a.dates && entries[i + 1] && !entries[i + 1].subtitle && entries[i + 1].dates) more.push(entries[++i]);
    if (!more.length) {
      out.push(a);
      continue;
    }
    const roles: DocRole[] = [{ title: a.subtitle, dates: a.dates, bullets: a.bullets }, ...more.map((m) => ({ title: m.title, dates: m.dates, bullets: m.bullets }))];
    const end = roles[0].dates.split(/\s*[–—-]\s*/).pop() ?? "";
    const start = roles[roles.length - 1].dates.split(/\s*[–—-]\s*/)[0] ?? "";
    // Bullets only under the last title mean one list for the whole time there: put them under the employer.
    const shared = roles.slice(0, -1).every((r) => !r.bullets.length);
    const bullets = shared ? roles[roles.length - 1].bullets : [];
    if (shared) roles[roles.length - 1] = { ...roles[roles.length - 1], bullets: [] };
    out.push({ title: a.title.replace(/\s{2,}/g, " "), subtitle: "", dates: start && end ? `${start} – ${end}` : a.dates, bullets, roles });
  }
  return out;
}

export function fileBase(doc: CvDoc, cvName: string): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return [clean(doc.name) || "CV", "CV", clean(cvName)].filter(Boolean).join("_");
}

// ---------------------------------------------------------------------------
// Print-ready HTML (for PDF)

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const CSS: Record<TemplateId, string> = {
  "two-column": `
    body { font-family: "Inter", "Helvetica Neue", Arial, sans-serif; color: #1f2430; font-size: 10pt; line-height: 1.4; }
    header { margin-bottom: 10pt; }
    h1 { font-size: 22pt; margin: 0; letter-spacing: -.01em; }
    .headline { color: #1f4fd1; font-weight: 600; margin-top: 2pt; }
    .cols { display: grid; grid-template-columns: 31% 1fr; gap: 0 16pt; align-items: start; }
    aside { background: #f1f4fa; padding: 10pt 11pt; border-radius: 4pt; font-size: 9.2pt; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
    aside section + section { margin-top: 11pt; }
    aside .contact div { margin-bottom: 3pt; overflow-wrap: anywhere; }
    aside .group { margin-bottom: 5pt; } aside .group b { display: block; }
    aside .chips span { display: block; }
    h2 { font-size: 9.5pt; text-transform: uppercase; letter-spacing: .08em; color: #1f4fd1; margin: 0 0 5pt; padding-bottom: 2pt; border-bottom: 1px solid #c9d4f2; }
    main h2 { margin-top: 12pt; } main section:first-child h2 { margin-top: 0; }
    .entry { margin: 0 0 7pt; } .row { display: flex; justify-content: space-between; gap: 10pt; }
    .t { font-weight: 600; } .d { color: #555; white-space: nowrap; font-size: 9pt; } .sub { color: #444; }
    ul { margin: 3pt 0 0; padding-left: 13pt; } li { margin: 0 0 2pt; }`,
  modern: `
    body { font-family: "Inter", "Helvetica Neue", Arial, sans-serif; color: #1f2430; font-size: 10.5pt; line-height: 1.42; }
    h1 { font-size: 22pt; margin: 0; letter-spacing: -.01em; }
    .headline { color: #1f4fd1; font-weight: 600; margin-top: 2pt; }
    .contact { color: #555; font-size: 9.5pt; margin-top: 4pt; }
    h2 { font-size: 10pt; text-transform: uppercase; letter-spacing: .08em; color: #1f4fd1; margin: 14pt 0 5pt; padding-bottom: 2pt; border-bottom: 1px solid #c9d4f2; }
    .entry { margin: 0 0 7pt; } .row { display: flex; justify-content: space-between; gap: 12pt; }
    .t { font-weight: 600; } .d { color: #555; white-space: nowrap; } .sub { color: #444; }
    ul { margin: 3pt 0 0; padding-left: 14pt; } li { margin: 0 0 2pt; }
    .group b { font-weight: 600; } .chips { color: #333; }`,
  classic: `
    body { font-family: Georgia, "Times New Roman", serif; color: #1a1a1a; font-size: 10.5pt; line-height: 1.4; }
    header { text-align: center; }
    h1 { font-size: 21pt; margin: 0; font-weight: normal; letter-spacing: .04em; }
    .headline { font-style: italic; margin-top: 3pt; }
    .contact { font-size: 9.5pt; margin-top: 4pt; }
    h2 { font-size: 10.5pt; font-variant: small-caps; letter-spacing: .1em; margin: 14pt 0 5pt; border-bottom: 1.5px solid #1a1a1a; padding-bottom: 1pt; font-weight: normal; }
    .entry { margin: 0 0 7pt; } .row { display: flex; justify-content: space-between; gap: 12pt; }
    .t { font-weight: bold; } .d { font-style: italic; white-space: nowrap; } .sub { font-style: italic; }
    ul { margin: 3pt 0 0; padding-left: 14pt; } li { margin: 0 0 2pt; }`,
  compact: `
    body { font-family: "Inter", "Helvetica Neue", Arial, sans-serif; color: #222; font-size: 9.5pt; line-height: 1.32; }
    h1 { font-size: 17pt; margin: 0; }
    .headline { font-weight: 600; margin-top: 1pt; }
    .contact { color: #555; font-size: 8.5pt; margin-top: 2pt; }
    h2 { font-size: 9pt; text-transform: uppercase; letter-spacing: .06em; margin: 9pt 0 3pt; padding: 2pt 5pt; background: #eef1f6; }
    .entry { margin: 0 0 4pt; } .row { display: flex; justify-content: space-between; gap: 10pt; }
    .t { font-weight: 600; } .d { color: #555; white-space: nowrap; } .sub { color: #444; }
    ul { margin: 2pt 0 0; padding-left: 12pt; } li { margin: 0 0 1pt; }`,
};

export function toHtml(doc: CvDoc, t: TemplateId, title: string): string {
  const sec = (s: DocSection) => `
    <section><h2>${esc(s.title)}</h2>
      ${s.entries
        .map(
          (e) => `<div class="entry"><div class="row"><span class="t">${esc(e.title)}</span><span class="d">${esc(e.dates)}</span></div>
            ${e.subtitle ? `<div class="sub">${esc(e.subtitle)}</div>` : ""}
            ${(e.roles ?? [])
              .map(
                (r) => `<div class="role"><div class="row"><span class="rt">${esc(r.title)}</span><span class="d">${esc(r.dates)}</span></div>
                  ${r.bullets.length ? `<ul>${r.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}</div>`,
              )
              .join("")}
            ${e.bullets.length ? `<ul>${e.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}</div>`,
        )
        .join("")}
      ${s.groups.map((g) => `<div class="group"><b>${esc(g.label)}:</b> ${esc(g.text)}</div>`).join("")}
      ${s.lines.map((l) => `<p style="margin:0 0 4pt">${esc(l)}</p>`).join("")}
      ${s.chips.length ? `<div class="chips">${s.chips.map(esc).join(" · ")}</div>` : ""}
    </section>`;
  const head = (extra = "") => `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 16mm 17mm; }
    html, body { margin: 0; } body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    section { break-inside: auto; } .entry .row, .entry .sub { break-after: avoid; } li { break-inside: avoid; } h2 { break-after: avoid; }
    .role { margin: 3pt 0 0 0; padding-left: 8pt; border-left: 2px solid #d5dbe8; } .role + .role { margin-top: 5pt; } .rt { font-weight: 500; color: #333; }
    .role:has(ul) + .role { margin-top: 7pt; }
    @media screen { body { max-width: 176mm; margin: 14mm auto; } }
    ${CSS[t]}${extra}
  </style></head><body>`;
  if (t === "two-column") {
    const side = doc.sections.filter((x) => isSidebar(x.title));
    const main = doc.sections.filter((x) => !isSidebar(x.title));
    const sideSec = (x: DocSection) => `<section><h2>${esc(x.title)}</h2>
      ${x.groups.map((g) => `<div class="group"><b>${esc(g.label)}</b>${esc(g.text)}</div>`).join("")}
      ${x.entries.map((e) => `<div class="entry"><div class="t">${esc(e.title)}</div>${e.subtitle ? `<div class="sub">${esc(e.subtitle)}</div>` : ""}${e.dates ? `<div class="d">${esc(e.dates)}</div>` : ""}${(e.roles ?? []).map((r) => `<div class="sub">${esc(r.title)}, ${esc(r.dates)}</div>`).join("")}${e.bullets.map((b) => `<div>${esc(b)}</div>`).join("")}</div>`).join("")}
      ${x.lines.map((l) => `<p style="margin:0 0 4pt">${esc(l)}</p>`).join("")}
      ${x.chips.length ? `<div class="chips">${x.chips.flatMap((c) => c.split(/\s*[|·]\s*/)).map((c) => `<span>${esc(c)}</span>`).join("")}</div>` : ""}
    </section>`;
    const contact = doc.contact.flatMap((c) => c.split(/\s*[|·]\s*/)).filter(Boolean);
    return `${head()}
      <header><h1>${esc(doc.name)}</h1>${doc.headline ? `<div class="headline">${esc(doc.headline)}</div>` : ""}</header>
      <div class="cols">
        <aside>
          ${contact.length ? `<section><h2>Contact</h2><div class="contact">${contact.map((c) => `<div>${esc(c).replace("@", "@<wbr>")}</div>`).join("")}</div></section>` : ""}
          ${side.map(sideSec).join("")}
        </aside>
        <main>
          ${doc.summary.length ? `<section><h2>Profile</h2><p style="margin:0">${doc.summary.map(esc).join(" ")}</p></section>` : ""}
          ${main.map(sec).join("")}
        </main>
      </div>
    </body></html>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 16mm 17mm; }
    html, body { margin: 0; } body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    section { break-inside: auto; } .entry .row, .entry .sub { break-after: avoid; } li { break-inside: avoid; } h2 { break-after: avoid; }
    .role { margin: 3pt 0 0 0; padding-left: 8pt; border-left: 2px solid #d5dbe8; } .role + .role { margin-top: 5pt; } .rt { font-weight: 500; color: #333; }
    .role:has(ul) + .role { margin-top: 7pt; }
    @media screen { body { max-width: 176mm; margin: 14mm auto; } }
    ${CSS[t]}
  </style></head><body>
    <header><h1>${esc(doc.name)}</h1>
      ${doc.headline ? `<div class="headline">${esc(doc.headline)}</div>` : ""}
      ${doc.contact.length ? `<div class="contact">${doc.contact.map(esc).join(" · ")}</div>` : ""}
    </header>
    ${doc.summary.length ? `<section><p style="margin:10pt 0 0">${doc.summary.map(esc).join(" ")}</p></section>` : ""}
    ${doc.sections.map(sec).join("")}
  </body></html>`;
}

// ---------------------------------------------------------------------------
// Word (.docx)

export async function toDocx(doc: CvDoc, t: TemplateId): Promise<Blob> {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, AlignmentType, BorderStyle, TabStopType, LevelFormat, ShadingType, Table, TableRow, TableCell, WidthType, VerticalAlign } = d;
  const two = t === "two-column";
  const font = t === "classic" ? "Georgia" : "Calibri";
  const size = t === "compact" ? 19 : two ? 20 : 21; // half-points
  const accent = t === "modern" || two ? "1F4FD1" : "1A1A1A";
  const gap = t === "compact" ? 60 : 100;
  const right = 11906 - 2 * 1020; // A4 width minus the margins, in twips

  const heading = (title: string) =>
    new Paragraph({
      spacing: { before: t === "compact" ? 160 : 260, after: 80 },
      // Inside the two-column table, "keep with next" would stop the table splitting across pages.
      keepNext: !two,
      ...(t === "compact"
        ? { shading: { type: ShadingType.CLEAR, color: "auto", fill: "EEF1F6" } }
        : { border: { bottom: { style: BorderStyle.SINGLE, size: t === "classic" ? 10 : 6, color: t === "modern" ? "C9D4F2" : "1A1A1A", space: 2 } } }),
      children: [
        new TextRun({
          text: t === "classic" ? title : title.toUpperCase(),
          bold: t !== "classic",
          smallCaps: t === "classic",
          color: accent,
          size: t === "compact" ? 18 : 20,
          characterSpacing: 20,
        }),
      ],
    });

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];
  const center = t === "classic" ? AlignmentType.CENTER : AlignmentType.LEFT;
  children.push(new Paragraph({ alignment: center, children: [new TextRun({ text: doc.name, size: t === "compact" ? 34 : 44, bold: t !== "classic" })] }));
  if (doc.headline)
    children.push(
      new Paragraph({ alignment: center, spacing: { before: 40 }, children: [new TextRun({ text: doc.headline, color: t === "modern" || two ? accent : undefined, bold: t !== "classic", italics: t === "classic" })] }),
    );
  if (doc.contact.length && !two)
    children.push(new Paragraph({ alignment: center, spacing: { before: 60 }, children: [new TextRun({ text: doc.contact.join(" · "), size: size - 2, color: "555555" })] }));
  if (doc.summary.length && !two) children.push(new Paragraph({ spacing: { before: 160 }, children: [new TextRun({ text: doc.summary.join(" ") })] }));
  if (two) children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));

  const render = (sections: DocSection[], out: InstanceType<typeof Paragraph>[], width: number, narrow = false) => {
    for (const s of sections) {
      out.push(heading(s.title));
      for (const e of s.entries) {
        if (narrow) {
          out.push(new Paragraph({ spacing: { before: 40 }, children: [new TextRun({ text: e.title, bold: true })] }));
          if (e.subtitle) out.push(new Paragraph({ children: [new TextRun({ text: e.subtitle, color: "444444" })] }));
          if (e.dates) out.push(new Paragraph({ children: [new TextRun({ text: e.dates, color: "555555", size: size - 2 })] }));
          for (const r of e.roles ?? []) out.push(new Paragraph({ children: [new TextRun({ text: `${r.title}, ${r.dates}`, color: "444444" })] }));
          for (const b of e.bullets) out.push(new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: b })] }));
          continue;
        }
        out.push(
          new Paragraph({
            keepNext: !two,
            spacing: { before: gap },
            tabStops: [{ type: TabStopType.RIGHT, position: width }],
            children: [new TextRun({ text: e.title, bold: true }), ...(e.dates ? [new TextRun({ text: `\t${e.dates}`, color: "555555", italics: t === "classic" })] : [])],
          }),
        );
        if (e.subtitle) out.push(new Paragraph({ keepNext: !two && e.bullets.length > 0, children: [new TextRun({ text: e.subtitle, italics: t === "classic", color: "444444" })] }));
        for (const r of e.roles ?? []) {
          out.push(
            new Paragraph({
              keepNext: !two,
              spacing: { before: t === "compact" ? 30 : 60 },
              indent: { left: 160 },
              border: { left: { style: BorderStyle.SINGLE, size: 8, color: "D5DBE8", space: 6 } },
              tabStops: [{ type: TabStopType.RIGHT, position: width }],
              children: [new TextRun({ text: r.title, italics: t === "classic", color: "333333" }), ...(r.dates ? [new TextRun({ text: `\t${r.dates}`, color: "555555", italics: t === "classic" })] : [])],
            }),
          );
          for (const b of r.bullets) out.push(new Paragraph({ numbering: { reference: "dots", level: 0 }, spacing: { after: 30 }, children: [new TextRun({ text: b })] }));
        }
        for (const b of e.bullets) out.push(new Paragraph({ numbering: { reference: "dots", level: 0 }, spacing: { after: 30 }, children: [new TextRun({ text: b })] }));
      }
      for (const g of s.groups)
        out.push(
          narrow
            ? new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: g.label, bold: true, break: 0 }), new TextRun({ text: g.text, break: 1 })] })
            : new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `${g.label}: `, bold: true }), new TextRun({ text: g.text })] }),
        );
      for (const l of s.lines) out.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: l })] }));
      if (s.chips.length) {
        const items = narrow ? s.chips.flatMap((c) => c.split(/\s*[|·]\s*/)).filter(Boolean) : [s.chips.join(" · ")];
        for (const c of items) out.push(new Paragraph({ children: [new TextRun({ text: c })] }));
      }
    }
  };

  if (two) {
    const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
    const sideW = Math.round(right * 0.32);
    const side: InstanceType<typeof Paragraph>[] = [];
    const contact = doc.contact.flatMap((c) => c.split(/\s*[|·]\s*/)).filter(Boolean);
    if (contact.length) {
      side.push(heading("Contact"));
      for (const c of contact) side.push(new Paragraph({ spacing: { after: 30 }, children: [new TextRun({ text: c, size: size - 1 })] }));
    }
    render(doc.sections.filter((x) => isSidebar(x.title)), side, sideW, true);
    const main: InstanceType<typeof Paragraph>[] = [];
    if (doc.summary.length) {
      main.push(heading("Profile"));
      main.push(new Paragraph({ children: [new TextRun({ text: doc.summary.join(" ") })] }));
    }
    render(doc.sections.filter((x) => !isSidebar(x.title)), main, right - sideW - 300);
    children.push(
      new Table({
        width: { size: right, type: WidthType.DXA },
        columnWidths: [sideW, right - sideW],
        borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                width: { size: sideW, type: WidthType.DXA },
                shading: { type: ShadingType.CLEAR, color: "auto", fill: "F1F4FA" },
                margins: { top: 160, bottom: 160, left: 160, right: 160 },
                verticalAlign: VerticalAlign.TOP,
                children: side.length ? side : [new Paragraph("")],
              }),
              new TableCell({
                width: { size: right - sideW, type: WidthType.DXA },
                margins: { top: 0, bottom: 0, left: 300, right: 0 },
                verticalAlign: VerticalAlign.TOP,
                children: main.length ? main : [new Paragraph("")],
              }),
            ],
          }),
        ],
      }),
    );
  } else {
    const flat: InstanceType<typeof Paragraph>[] = [];
    render(doc.sections, flat, right);
    children.push(...flat);
  }

  const file = new Document({
    creator: doc.name,
    title: `${doc.name} CV`,
    styles: { default: { document: { run: { font, size } } } },
    numbering: {
      config: [{ reference: "dots", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 280, hanging: 200 } } } }] }],
    },
    sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 964, bottom: 964, left: 1020, right: 1020 } } }, children }],
  });
  return Packer.toBlob(file);
}

/** Sections that go in the sidebar of the two-column template; the rest go in the main column. */
export const isSidebar = (title: string) => /competenc|skill|language|education|certif|award|interest|publication|course|tools|kenntnisse|sprachen|ausbildung/i.test(title);
