import { describe, expect, it } from "vitest";
import { agreement, latestRuns, summarizeModel } from "../src/lib/compare";
import { getLlm, modelPrices } from "../src/lib/llm";
import { runCheckAll } from "../src/lib/pipeline";
import type { Run } from "../src/lib/types";

const run = (o: Partial<Run>): Run => ({ id: Math.random().toString(), job_id: "j1", created_at: "2027-01-01T10:00:00Z", kind: "check", model: "azure:a", prompt_version: "v7", agent_verdict: "apply", total_ms: 30000, ...o });

describe("model comparison", () => {
  it("takes the latest run per job, for one model and version only", () => {
    const rs = [
      run({ agent_verdict: "skip", created_at: "2027-01-01T09:00:00Z" }),
      run({ agent_verdict: "apply" }),
      run({ job_id: "j2", prompt_version: "v6" }),
      run({ job_id: "j3", model: "azure:b" }),
    ];
    const m = latestRuns(rs, "azure:a", "v7");
    expect([...m.keys()]).toEqual(["j1"]);
    expect(m.get("j1")!.agent_verdict).toBe("apply");
  });

  it("sums time, tokens, cost and agreement with you", () => {
    const m = latestRuns(
      [run({ usage: { input: 20000, output: 4000, calls: 3 }, rejected: "1", decision: "send" }), run({ job_id: "j2", agent_verdict: "skip", usage: { input: 10000, output: 2000, calls: 3 }, decision: "no_tailor" })],
      "azure:a",
      "v7",
    );
    const s = summarizeModel("azure:a", m, new Map([["j1", "apply"], ["j2", "stretch"]]), { input: 1, output: 10 });
    expect(s).toMatchObject({ runs: 2, avgIn: 15000, avgOut: 3000, rejected: 1, judged: 2, agree: 1, decisions: { send: 1, no_tailor: 1 } });
    expect(s.avgCost).toBeCloseTo((15000 * 1 + 3000 * 10) / 1e6);
  });

  it("counts jobs where the models agree", () => {
    const a = latestRuns([run({}), run({ job_id: "j2", decision: "send" })], "azure:a", "v7");
    const b = latestRuns([run({ model: "azure:b" }), run({ job_id: "j2", model: "azure:b", agent_verdict: "skip", decision: "send" })], "azure:b", "v7");
    expect(agreement([a, b])).toEqual({ both: 2, sameVerdict: 1, sameDecision: 2 });
  });

  it("reads prices per million tokens", () => {
    process.env.MODEL_PRICES = "gpt-6-luna=1.25/10, gemini=0.1/0.4";
    expect(modelPrices()).toEqual({ "gpt-6-luna": { input: 1.25, output: 10 }, gemini: { input: 0.1, output: 0.4 } });
    delete process.env.MODEL_PRICES;
  });

  it("records the tokens a check used", async () => {
    const { result } = await runCheckAll(getLlm("mock"), "Product Owner\n- Backlog management in Jira", { docs: [{ id: "po", name: "PO", text: "Alex\nBacklog management in Jira", kind: "cv", sendable: true }] });
    expect(result.usage?.calls).toBe(3);
    expect(result.usage!.input).toBeGreaterThan(0);
  });
});
