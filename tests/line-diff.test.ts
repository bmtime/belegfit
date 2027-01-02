import { describe, expect, it } from "vitest";
import { diffLines, hunks } from "@/lib/line-diff";
import { insertPoint, parseMaster } from "@/lib/master";

describe("diffLines", () => {
  it("finds an added and a changed line", () => {
    const ops = diffLines("a\nb\nc\nd", "a\nb\nx\nc\nD");
    expect(ops.filter((o) => o.type !== "same")).toEqual([
      { type: "add", text: "x" },
      { type: "del", text: "d" },
      { type: "add", text: "D" },
    ]);
    const h = hunks(ops, 1);
    expect(h.added).toBe(2);
    expect(h.removed).toBe(1);
    expect(h.hunks[0].skippedBefore).toBe(1);
  });
  it("is empty when nothing changed", () => {
    expect(hunks(diffLines("a\nb", "a\nb")).hunks).toEqual([]);
  });
});

const MASTER = `CAREER MASTER

PROJECTS AND ROLES
1. GenAI research assistant  2023 - 2024
Your role: Technical lead and developer.
Built a retrieval app over 2,000 papers.
Best for: AI engineer, product owner
Careful: Never write "led the research team".
2. Dietary assessment suite  2021 - 2023
Your role: Technical product owner.
- Ran the backlog for three apps.

EDUCATION
MSc Informatics, USI, 2014`;

describe("insertPoint", () => {
  const m = parseMaster(MASTER);
  const [genai, diet] = m.items;
  it("adds the point after the item's last point, before Best for and Careful", () => {
    const out = insertPoint(MASTER, genai.id, "Shipped it to 40 scientists.")!;
    const lines = out.split("\n");
    expect(lines[lines.indexOf("Built a retrieval app over 2,000 papers.") + 1]).toBe("Shipped it to 40 scientists.");
    expect(parseMaster(out).items[0].points.map((p) => p.text)).toContain("Shipped it to 40 scientists.");
    expect(parseMaster(out).items[1].points).toHaveLength(1);
  });
  it("keeps the item's bullet style", () => {
    const out = insertPoint(MASTER, diet.id, "Set up user testing")!;
    expect(out).toContain("- Ran the backlog for three apps.\n- Set up user testing\n\nEDUCATION");
  });
  it("says null for an unknown item or empty text", () => {
    expect(insertPoint(MASTER, "nope", "x")).toBeNull();
    expect(insertPoint(MASTER, genai.id, "   ")).toBeNull();
  });
  it("a CONFIRM point waits for your OK", () => {
    const out = insertPoint(MASTER, genai.id, "Saved 30% of review time (CONFIRM)")!;
    expect(parseMaster(out).items[0].points.find((p) => p.text.startsWith("Saved"))?.confirm).toBe(true);
  });
});

import { guessItem } from "@/components/AddToMaster";
describe("guessItem", () => {
  it("picks the project that shares the most words with the note", () => {
    const m = parseMaster(MASTER);
    expect(guessItem(m.items, "I built the retrieval app with papers and embeddings")?.title).toBe("GenAI research assistant");
    expect(guessItem(m.items, "backlog for the apps")?.title).toBe("Dietary assessment suite");
  });
});
