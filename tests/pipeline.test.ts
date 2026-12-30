import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { getLlm } from "../src/lib/llm";
import { runCheck, runDraft } from "../src/lib/pipeline";

const cv = readFileSync("data/cv.example.md", "utf8");
const golden = readFileSync("evals/golden.example.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("pipeline with the mock model", () => {
  it("runs a full check and a draft end to end", async () => {
    const llm = getLlm("mock");
    const r = await runCheck(llm, cv, golden[0].ad);
    expect(r.extract.requirements.length).toBeGreaterThan(3);
    expect(r.matches).toHaveLength(r.extract.requirements.length);
    expect(["apply", "stretch", "skip"]).toContain(r.verdict.verdict);
    expect(r.trace.map((t) => t.step)).toEqual(["extract", "match", "grounding check", "verdict"]);
    // Every kept match must quote the CV for real.
    for (const m of r.matches.filter((m) => m.status !== "missing")) {
      expect(cv.toLowerCase()).toContain(m.quote.toLowerCase());
    }

    const d = await runDraft(llm, cv, r, "English");
    expect(d.draft.bullets.length).toBeGreaterThan(0);
    expect(d.bad_line_refs).toBe(0);
  });

  it("refuses to run without a CV", async () => {
    await expect(runCheck(getLlm("mock"), "", golden[0].ad)).rejects.toThrow(/CV/);
  });
});
