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

import { runInterview } from "../src/lib/pipeline";
import { byModelFromRuns } from "../src/lib/evals";

describe("interview prep with the mock model", () => {
  it("returns questions that cite only real CV lines", async () => {
    const llm = getLlm("mock");
    const r = await runCheck(llm, cv, golden[0].ad);
    const i = await runInterview(llm, cv, r);
    expect(i.interview.questions.length).toBeGreaterThan(0);
    expect(i.bad_line_refs).toBe(0);
    expect(i.trace[0].step).toBe("interview");
  });
});

describe("byModelFromRuns", () => {
  it("scores every check run against your verdict", () => {
    const jobs = [{ id: "a", my_verdict: "apply" }, { id: "b", my_verdict: "skip" }] as never[];
    const runs = [
      { id: "1", job_id: "a", kind: "check", model: "m1", prompt_version: "v1", agent_verdict: "apply", total_ms: 2000, created_at: "" },
      { id: "2", job_id: "b", kind: "check", model: "m1", prompt_version: "v1", agent_verdict: "apply", total_ms: 4000, created_at: "" },
      { id: "3", job_id: "a", kind: "draft", model: "m1", prompt_version: "v1", agent_verdict: null, total_ms: 1000, created_at: "" },
    ] as never[];
    const [m] = byModelFromRuns(jobs, runs);
    expect(m).toMatchObject({ key: "m1 · v1", runs: 2, judged: 2, agree: 1, medianSec: 3 });
  });
});

describe("comparing CVs", () => {
  it("reuses the extracted requirements and skips the extract call", async () => {
    const llm = getLlm("mock");
    const first = await runCheck(llm, cv, golden[0].ad);
    const other = await runCheck(llm, "Languages: German C2\nRan Scrum and Jira backlog for a product team", "", { extract: first.extract });
    expect(other.extract.requirements).toEqual(first.extract.requirements);
    expect(other.trace.map((t) => t.step)).toEqual(["match", "grounding check", "verdict"]);
  });
});

import { runReassess } from "../src/lib/pipeline";
import { reqKey } from "../src/lib/grounding";

describe("re-assess with notes", () => {
  it("sends notes keyed by requirement text and returns a status per noted row", async () => {
    const llm = getLlm("mock");
    const r = await runCheck(llm, cv, golden[0].ad);
    const req = r.extract.requirements[0];
    const feedback = { rows: { [reqKey(req.text)]: { req_text: req.text, comment: "I did this for 3 years", status: "matched" as const, at: "" } } };
    const out = await runReassess(llm, r, feedback);
    expect(out.rows).toEqual([{ req_id: req.id, status: "matched", reason: expect.any(String) }]);
    expect(["apply", "stretch", "skip"]).toContain(out.verdict.verdict);
  });
  it("refuses without notes", async () => {
    const r = await runCheck(getLlm("mock"), cv, golden[0].ad);
    await expect(runReassess(getLlm("mock"), r, { rows: {} })).rejects.toThrow(/note/);
  });
});
