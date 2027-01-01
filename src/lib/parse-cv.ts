import { normalize } from "./grounding";
import type { PdfItem } from "./linkedin-pdf";

export const MAX_CV_BYTES = 4_000_000; // Vercel accepts request bodies up to about 4.5 MB

export type ParsedCv = { text: string; format: "pdf" | "docx" | "text"; pages?: number; layout?: "linkedin" };

/**
 * Reads the text out of a CV file. No AI: the text comes out exactly as it is
 * in the file, so nothing can be invented at this step.
 */
export async function parseCvFile(bytes: Uint8Array, name: string, mime = ""): Promise<ParsedCv> {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (bytes.byteLength > MAX_CV_BYTES) throw new Error("That file is over 4 MB. Save a smaller copy, for example without photos.");

  if (ext === "pdf" || mime === "application/pdf" || startsWith(bytes, "%PDF")) {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    // LinkedIn's "Save to PDF" is read by layout, so the sidebar and wrapped lines come out right.
    const li = await readLinkedInPdf(pdf).catch(() => null);
    if (li) return { text: li, format: "pdf", pages: pdf.numPages, layout: "linkedin" };
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const joined = (text as string[]).map(tidyWhitespace).join("\n\n").trim();
    if (joined.length < 50) {
      throw new Error("This PDF has almost no text in it. It may be a scan or a picture. Export it again from Word or Google Docs, or paste the text.");
    }
    return { text: joined, format: "pdf", pages: totalPages };
  }

  if (ext === "docx" || mime.includes("officedocument.wordprocessingml")) {
    const mammoth = await import("mammoth");
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return { text: tidyWhitespace(value), format: "docx" };
  }

  if (ext === "doc") throw new Error("Old .doc files can't be read. Open it in Word and save it as .docx or PDF.");
  if (["pages", "odt", "rtf"].includes(ext)) throw new Error(`.${ext} files can't be read yet. Export it as PDF or .docx.`);

  if (["txt", "md", "markdown", ""].includes(ext) || mime.startsWith("text/")) {
    return { text: tidyWhitespace(new TextDecoder().decode(bytes)), format: "text" };
  }
  throw new Error("Upload a PDF, a Word file (.docx) or a text file.");
}

type PdfDoc = { numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }> };

async function readLinkedInPdf(pdf: PdfDoc): Promise<string | null> {
  const { linkedInPdfToText } = await import("./linkedin-pdf");
  const pages: PdfItem[][] = [];
  for (let p = 1; p <= Math.min(pdf.numPages, 20); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent();
    pages.push(
      (tc.items as { str?: string; transform?: number[] }[])
        .filter((it) => typeof it.str === "string" && Array.isArray(it.transform))
        .map((it) => ({ str: it.str!, x: it.transform![4], y: it.transform![5], size: Math.hypot(it.transform![0], it.transform![1]) })),
    );
  }
  return linkedInPdfToText(pages);
}

function startsWith(bytes: Uint8Array, s: string) {
  return s.split("").every((c, i) => bytes[i] === c.charCodeAt(0));
}

function tidyWhitespace(s: string): string {
  // A tab or a run of spaces stays as two spaces: documents use it to separate a title from its dates or notes.
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[ ]*\t[ \t]*/g, "  ")
    .replace(/ {3,}/g, "  ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The check behind "Tidy with AI": the model may reorder and rejoin the CV,
 * but every line it returns must appear in the original, word for word.
 * Spaces are ignored so lines broken or hyphenated in a PDF still match.
 */
export function verifyTidyLines(original: string, lines: string[]): { kept: string[]; dropped: string[] } {
  const squash = (s: string) => normalize(s).replace(/\s+/g, "");
  const source = squash(original);
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const s = squash(line);
    if (s.length === 0) continue;
    (source.includes(s) ? kept : dropped).push(line);
  }
  return { kept, dropped };
}
