import { describe, expect, it } from "vitest";
import { usageBy } from "@/lib/usage";
import type { Run } from "@/lib/types";

const run = (o: Partial<Run>): Run => ({ id: Math.random().toString(), job_id: "j", created_at: "2027-01-02T10:00:00Z", kind: "check", model: "azure:a", prompt_version: "v7", agent_verdict: "apply", total_ms: 1, usage: { input: 1000, output: 200, calls: 3 }, ...o });
const now = Date.parse("2027-01-02T12:00:00Z");

describe("usageBy", () => {
  it("adds up tokens per day, newest first, and prices them when it can", () => {
    const rows = usageBy([run({}), run({}), run({ created_at: "2027-01-01T10:00:00Z" }), run({ usage: null })], "day", () => ({ input: 1, output: 4 }), 14, now);
    expect(rows.map((r) => [r.key, r.runs, r.input, r.output])).toEqual([
      ["2027-01-02", 2, 2000, 400],
      ["2027-01-01", 1, 1000, 200],
    ]);
    expect(rows[0].cost).toBeCloseTo((2000 * 1 + 400 * 4) / 1e6);
  });
  it("leaves cost empty when a model has no price, and drops old runs", () => {
    const rows = usageBy([run({ model: "azure:b" }), run({ created_at: "2026-11-01T00:00:00Z" })], "model", () => null, 14, now);
    expect(rows).toEqual([{ key: "azure:b", runs: 1, input: 1000, output: 200, cost: null }]);
  });
});
