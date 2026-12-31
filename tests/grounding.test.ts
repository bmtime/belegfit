import { describe, expect, it } from "vitest";
import { badLineRefs, groundMatches, normalize, numberCv, ruleVerdict } from "../src/lib/grounding";
import { parseJsonLoose } from "../src/lib/llm";
import type { Requirement } from "../src/lib/schemas";

const cv = numberCv(`Alex Example

Ran sprint planning in Jira for a team of 6
Languages: English C2, German B1`);

const reqs: Requirement[] = [
  { id: "r1", text: "Scrum and Jira", type: "must", category: "skill" },
  { id: "r2", text: "German C1", type: "must", category: "language", level: "C1" },
  { id: "r3", text: "Insurance", type: "nice", category: "domain" },
];

describe("numberCv", () => {
  it("numbers non-empty lines from 1", () => {
    expect(cv.map((l) => l.n)).toEqual([1, 2, 3]);
    expect(cv[1].text).toBe("Ran sprint planning in Jira for a team of 6");
  });
});

describe("normalize", () => {
  it("ignores case, accents and punctuation", () => {
    expect(normalize("Führte  Sprint-Planung!")).toBe("fuhrte sprint planung");
  });
});

describe("groundMatches", () => {
  it("keeps a real quote", () => {
    const [m] = groundMatches(reqs.slice(0, 1), [
      { req_id: "r1", status: "matched", cv_lines: [2], quote: "sprint planning in Jira", note: "" },
    ], cv);
    expect(m.status).toBe("matched");
    expect(m.downgraded).toBe(false);
  });

  it("fixes a wrong line number when the quote is elsewhere", () => {
    const [m] = groundMatches(reqs.slice(0, 1), [
      { req_id: "r1", status: "matched", cv_lines: [3], quote: "Sprint planning in JIRA", note: "" },
    ], cv);
    expect(m.cv_lines).toEqual([2]);
    expect(m.status).toBe("matched");
  });

  it("downgrades an invented quote to missing", () => {
    const [, m] = groundMatches(reqs.slice(0, 2), [
      { req_id: "r1", status: "missing", cv_lines: [], quote: "", note: "" },
      { req_id: "r2", status: "matched", cv_lines: [3], quote: "fluent German C1", note: "speaks German" },
    ], cv);
    expect(m.status).toBe("missing");
    expect(m.downgraded).toBe(true);
  });

  it("adds a missing entry when the model skipped a requirement", () => {
    const out = groundMatches(reqs, [], cv);
    expect(out).toHaveLength(3);
    expect(out.every((m) => m.status === "missing")).toBe(true);
  });
});

describe("ruleVerdict", () => {
  const m = (req_id: string, status: "matched" | "partial" | "missing") =>
    ({ req_id, status, cv_lines: [], quote: "", note: "", downgraded: false });

  it("apply when all musts are covered", () => {
    expect(ruleVerdict(reqs, [m("r1", "matched"), m("r2", "partial"), m("r3", "missing")])).toBe("apply");
  });
  it("stretch with one missing must", () => {
    expect(ruleVerdict(reqs, [m("r1", "matched"), m("r2", "missing"), m("r3", "missing")])).toBe("stretch");
  });
  it("skip with two missing musts", () => {
    expect(ruleVerdict(reqs, [m("r1", "missing"), m("r2", "missing"), m("r3", "matched")])).toBe("skip");
  });
});

describe("badLineRefs", () => {
  it("counts references to lines that don't exist, and empty references", () => {
    expect(badLineRefs([1, 2, 3], [[1], [2, 9], []])).toBe(2);
  });
});

describe("parseJsonLoose", () => {
  it("reads fenced JSON and JSON with text around it", () => {
    expect(parseJsonLoose('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('Here you go: {"a":2} hope that helps')).toEqual({ a: 2 });
  });
});

import { supabaseUrl } from "../src/lib/supabase-url";
describe("supabaseUrl", () => {
  it("strips paths and slashes, and adds https", () => {
    expect(supabaseUrl("https://abcd.supabase.co/rest/v1/")).toBe("https://abcd.supabase.co");
    expect(supabaseUrl(" abcd.supabase.co ")).toBe("https://abcd.supabase.co");
  });
  it("rejects the dashboard address", () => {
    expect(() => supabaseUrl("https://supabase.com/dashboard/project/abcd")).toThrow(/dashboard/);
  });
});
