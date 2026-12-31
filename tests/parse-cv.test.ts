import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseCvFile, verifyTidyLines } from "../src/lib/parse-cv";

const read = (p: string) => new Uint8Array(readFileSync(p));

describe("parseCvFile", () => {
  it("reads a PDF", async () => {
    const r = await parseCvFile(read("tests/fixtures/cv.example.pdf"), "cv.pdf");
    expect(r.format).toBe("pdf");
    expect(r.pages).toBe(1);
    expect(r.text).toContain("Ran sprint planning and backlog management in Jira");
    expect(r.text).toContain("German B1");
  });

  it("reads a Word file", async () => {
    const r = await parseCvFile(read("tests/fixtures/cv.example.docx"), "cv.docx");
    expect(r.format).toBe("docx");
    expect(r.text).toContain("Defined usage KPIs and dashboards for every launch");
  });

  it("reads plain text", async () => {
    const r = await parseCvFile(new TextEncoder().encode("Line one\r\n\r\n\r\nLine two"), "cv.txt");
    expect(r.text).toBe("Line one\n\nLine two");
  });

  it("explains files it can't read", async () => {
    await expect(parseCvFile(new Uint8Array([1, 2, 3]), "cv.doc")).rejects.toThrow(/\.docx/);
    await expect(parseCvFile(new Uint8Array([1, 2, 3]), "cv.png")).rejects.toThrow(/PDF/);
  });
});

describe("verifyTidyLines", () => {
  const original = "Experience\n• Ran sprint planning and back-\nlog management in Jira for a\nteam of 6\nLanguages: German B1";
  it("keeps lines that were only re-joined, even across a hyphen", () => {
    const { kept, dropped } = verifyTidyLines(original, ["Experience", "Ran sprint planning and backlog management in Jira for a team of 6", "Languages: German B1"]);
    expect(kept).toHaveLength(3);
    expect(dropped).toHaveLength(0);
  });
  it("drops lines the model reworded or invented", () => {
    const { kept, dropped } = verifyTidyLines(original, ["Led sprint planning for a team of 6", "Languages: German C1", "Experience"]);
    expect(kept).toEqual(["Experience"]);
    expect(dropped).toHaveLength(2);
  });
});
