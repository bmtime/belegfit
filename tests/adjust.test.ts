import { describe, expect, it } from "vitest";
import { applyEdits, checkEdits, numberedLines } from "@/lib/adjust";
import type { Addition } from "@/lib/coverage";
import { runAdjust } from "@/lib/pipeline";
import { getLlm } from "@/lib/llm";
import type { CheckResult } from "@/lib/schemas";

const cv = `Jane Doe
jane@example.com

EXPERIENCE
Product Owner, Acme AG
- Ran the backlog for a data platform

- Worked with 5 data scientists
EDUCATION
MSc Informatics`;

const add = (req_id: string, text: string, requirement = "req"): Addition => ({ req_id, requirement, type: "must", text, from: "M", from_name: "Career Master", now: "missing" });

describe("numberedLines", () => {
  it("numbers non-blank lines like the fit check", () => {
    const l = numberedLines(cv);
    expect(l[0]).toMatchObject({ n: 1, idx: 0 });
    expect(l[5]).toMatchObject({ n: 6, idx: 7, text: "- Worked with 5 data scientists" });
  });
});

describe("applyEdits", () => {
  it("inserts after a line with its bullet, keeps blank lines, replaces in place", () => {
    const out = applyEdits(cv, [
      { action: "insert", line: 5, text: "Set up A/B tests" },
      { action: "insert", line: 5, text: "Wrote the roadmap" },
      { action: "replace", line: 6, text: "- Worked with 5 data scientists and 2 designers" },
    ]);
    expect(out.split("\n")).toEqual([
      "Jane Doe",
      "jane@example.com",
      "",
      "EXPERIENCE",
      "Product Owner, Acme AG",
      "- Ran the backlog for a data platform",
      "- Set up A/B tests",
      "- Wrote the roadmap",
      "",
      "- Worked with 5 data scientists and 2 designers",
      "EDUCATION",
      "MSc Informatics",
    ]);
  });

  it("ignores edits for lines that don't exist or are empty", () => {
    expect(applyEdits(cv, [{ action: "insert", line: 99, text: "x" }, { action: "insert", line: 2, text: "  " }])).toBe(cv);
  });
});

describe("checkEdits", () => {
  it("falls back to the end for unplaced lines and turns heading replacements into inserts", () => {
    const e = checkEdits(
      [
        { id: "r1", action: "replace", line: 3, text: "Led pricing experiments" },
        { id: "bogus", action: "insert", line: 5, text: "x" },
      ],
      [add("r1", "Ran pricing experiments"), add("r2", "Built dashboards in Power BI")],
      cv,
      ["Ran pricing experiments", "Built dashboards in Power BI"],
      { avoid: [], led_only: ["Nothing"] },
    );
    expect(e[0]).toMatchObject({ id: "r1", action: "insert", line: 3, anchor: "EXPERIENCE" });
    expect(e[0].warnings.some((w) => w.includes("led"))).toBe(true);
    expect(e[1]).toMatchObject({ id: "r2", action: "insert", line: 8, text: "Built dashboards in Power BI", fallback: true });
  });

  it("warns about terms not in your material", () => {
    const [e] = checkEdits([{ id: "r1", action: "insert", line: 5, text: "Cut costs by 40% with Snowflake" }], [add("r1", "Cut costs with dbt")], cv, ["Cut costs with dbt"]);
    expect(e.warnings.join(" ")).toMatch(/40%|Snowflake/);
  });
});

describe("runAdjust with the mock model", () => {
  it("places every addition and saves nothing", async () => {
    const check = { extract: { title: "PO" }, coverage: { decision: { kind: "adjust", cv_id: "c1", cv_name: "CV", add: [add("r1", "Built dashboards in Power BI")], gaps: [], why: "" } } } as unknown as CheckResult;
    const { edits } = await runAdjust(getLlm("mock"), check, { text: cv }, ["Built dashboards in Power BI"]);
    expect(edits).toHaveLength(1);
    expect(edits[0].text).toBe("Built dashboards in Power BI");
    expect(applyEdits(cv, edits).split("\n").at(-1)).toBe("Built dashboards in Power BI");
  });
});
