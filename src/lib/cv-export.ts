/**
 * Turns CV text into a document you can send: Word (.docx) or a print-ready page for PDF,
 * in one of a few templates. Only layout changes: every word comes from the CV text as it is.
 */
import { cleanText, structureCv } from "./cv-structure";

export type TemplateId = "classic" | "modern" | "compact";
export const TEMPLATES: { id: TemplateId; label: string; hint: string }[] = [
  { id: "modern", label: "Modern", hint: "Clean sans-serif, blue headings" },
  { id: "classic", label: "Classic", hint: "Serif, centred name, ruled headings" },
  { id: "compact", label: "Compact", hint: "Smaller type and spacing, fits more on two pages" },
];

export type DocEntry = { title: string; subtitle: string; dates: string; bullets: string[] };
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

export function fileBase(doc: CvDoc, cvName: string): string {
  const clean = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return [clean(doc.name) || "CV", "CV", clean(cvName)].filter(Boolean).join("_");
}

// ---------------------------------------------------------------------------
// Print-ready HTML (for PDF)

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const CSS: Record<TemplateId, string> = {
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
            ${e.bullets.length ? `<ul>${e.bullets.map((b) => `<li>${esc(b)}</li>`).join("")}</ul>` : ""}</div>`,
        )
        .join("")}
      ${s.groups.map((g) => `<div class="group"><b>${esc(g.label)}:</b> ${esc(g.text)}</div>`).join("")}
      ${s.lines.map((l) => `<p style="margin:0 0 4pt">${esc(l)}</p>`).join("")}
      ${s.chips.length ? `<div class="chips">${s.chips.map(esc).join(" · ")}</div>` : ""}
    </section>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 16mm 17mm; }
    html, body { margin: 0; } body { padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    section { break-inside: auto; } .entry .row, .entry .sub { break-after: avoid; } li { break-inside: avoid; } h2 { break-after: avoid; }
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
  const { Document, Packer, Paragraph, TextRun, AlignmentType, BorderStyle, TabStopType, LevelFormat, ShadingType } = d;
  const font = t === "classic" ? "Georgia" : "Calibri";
  const size = t === "compact" ? 19 : 21; // half-points
  const accent = t === "modern" ? "1F4FD1" : "1A1A1A";
  const gap = t === "compact" ? 60 : 100;
  const right = 11906 - 2 * 1020; // A4 width minus the margins, in twips

  const heading = (title: string) =>
    new Paragraph({
      spacing: { before: t === "compact" ? 160 : 260, after: 80 },
      keepNext: true,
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

  const children: InstanceType<typeof Paragraph>[] = [];
  const center = t === "classic" ? AlignmentType.CENTER : AlignmentType.LEFT;
  children.push(new Paragraph({ alignment: center, children: [new TextRun({ text: doc.name, size: t === "compact" ? 34 : 44, bold: t !== "classic" })] }));
  if (doc.headline)
    children.push(
      new Paragraph({ alignment: center, spacing: { before: 40 }, children: [new TextRun({ text: doc.headline, color: t === "modern" ? accent : undefined, bold: t !== "classic", italics: t === "classic" })] }),
    );
  if (doc.contact.length)
    children.push(new Paragraph({ alignment: center, spacing: { before: 60 }, children: [new TextRun({ text: doc.contact.join(" · "), size: size - 2, color: "555555" })] }));
  if (doc.summary.length) children.push(new Paragraph({ spacing: { before: 160 }, children: [new TextRun({ text: doc.summary.join(" ") })] }));

  for (const s of doc.sections) {
    children.push(heading(s.title));
    for (const e of s.entries) {
      children.push(
        new Paragraph({
          keepNext: true,
          spacing: { before: gap },
          tabStops: [{ type: TabStopType.RIGHT, position: right }],
          children: [new TextRun({ text: e.title, bold: true }), ...(e.dates ? [new TextRun({ text: `\t${e.dates}`, color: "555555", italics: t === "classic" })] : [])],
        }),
      );
      if (e.subtitle) children.push(new Paragraph({ keepNext: e.bullets.length > 0, children: [new TextRun({ text: e.subtitle, italics: t === "classic", color: "444444" })] }));
      for (const b of e.bullets) children.push(new Paragraph({ numbering: { reference: "dots", level: 0 }, spacing: { after: 30 }, children: [new TextRun({ text: b })] }));
    }
    for (const g of s.groups) children.push(new Paragraph({ spacing: { after: 40 }, children: [new TextRun({ text: `${g.label}: `, bold: true }), new TextRun({ text: g.text })] }));
    for (const l of s.lines) children.push(new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: l })] }));
    if (s.chips.length) children.push(new Paragraph({ children: [new TextRun({ text: s.chips.join(" · ") })] }));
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
