import { describe, expect, it } from "vitest";
import { buildPool, decide, groundPool, matchesFor, MASTER_ID, strengths, verdicts, type CoverageDoc } from "../src/lib/coverage";
import { getLlm } from "../src/lib/llm";
import { matchDuties, runCheckAll, runDraft } from "../src/lib/pipeline";
import { PROMPT_VERSION } from "../src/lib/prompts";

const req = (id: string, text: string, type: "must" | "nice" | "duty" = "must") => ({ id, text, type, category: "skill" as const, level: null, source: "" });
const docs: CoverageDoc[] = [
  { id: "po", name: "Technical Product Owner", kind: "cv", sendable: true },
  { id: "tl", name: "Tech Lead", kind: "cv", sendable: true },
  { id: "li", name: "LinkedIn", kind: "linkedin", sendable: false },
  { id: MASTER_ID, name: "Career Master", kind: "master", sendable: false },
];

describe("the evidence pool", () => {
  it("sends identical lines once and remembers every CV that has them", () => {
    const pool = buildPool(
      [
        { id: "po", text: "Alex\nBacklog management in Jira\nBuilt ML models" },
        { id: "tl", text: "Alex\nBacklog management in Jira.\nCode reviews" },
      ],
      [{ n: 7, text: "Built ML models", item: "Dietary suite" }],
    );
    const jira = pool.find((l) => l.text.startsWith("Backlog"))!;
    expect(jira.at.map((a) => a.doc)).toEqual(["po", "tl"]);
    expect(pool.find((l) => l.text === "Built ML models")!.at).toEqual([{ doc: "po", n: 3 }, { doc: MASTER_ID, n: 7 }]);
    expect(pool.filter((l) => l.text === "Alex")).toHaveLength(1);
  });

  it("drops quotes that aren't in the line, and fixes the line when the quote is elsewhere", () => {
    const pool = buildPool([{ id: "po", text: "Backlog management in Jira\nBuilt ML models" }], undefined);
    const g = groundPool(
      [req("r1", "Jira"), req("r2", "ML")],
      [
        { req_id: "r1", evidence: [{ line: "E2", quote: "management in Jira", strength: "matched" }] },
        { req_id: "r2", evidence: [{ line: "E2", quote: "invented deep learning platform", strength: "matched" }] },
      ],
      pool,
    );
    expect(g.rows[0].evidence[0].line).toBe("E1");
    expect(g.rows[1].evidence).toHaveLength(0);
    expect(g.rejected).toBe(1);
  });
});

function setup(evidence: Record<string, { docs: string[]; s: "matched" | "partial" }[]>, reqs = [req("r1", "A"), req("r2", "B"), req("r3", "C"), req("r4", "D")]) {
  const rows = strengths(
    reqs.map((q) => ({ req_id: q.id, note: "", evidence: (evidence[q.id] ?? []).map((e, i) => ({ line: `E${q.id}${i}`, quote: "x y z", strength: e.s, text: `line for ${q.text}`, docs: e.docs })) })),
    docs,
  );
  const v = verdicts(reqs, rows, docs);
  return { reqs, rows, v, d: decide(reqs, rows, docs, v.byDoc, v.potential) };
}

describe("the decision", () => {
  it("send: a CV already gets apply", () => {
    const { d } = setup({ r1: [{ docs: ["po"], s: "matched" }], r2: [{ docs: ["po"], s: "matched" }], r3: [{ docs: ["po"], s: "matched" }], r4: [{ docs: ["po"], s: "matched" }] });
    expect(d).toMatchObject({ kind: "send", cv_id: "po" });
  });
  it("adjust: the Master fills the gap, and the lines to add come from it", () => {
    const { d } = setup({
      r1: [{ docs: ["po"], s: "matched" }],
      r2: [{ docs: ["po"], s: "matched" }],
      r3: [{ docs: [MASTER_ID], s: "matched" }],
      r4: [{ docs: [MASTER_ID], s: "matched" }],
    });
    expect(d.kind).toBe("adjust");
    expect(d.cv_id).toBe("po");
    expect(d.add.map((a) => [a.req_id, a.from])).toEqual([["r3", MASTER_ID], ["r4", MASTER_ID]]);
  });
  it("tailor: everything together gets apply, but every CV misses more than three", () => {
    const five = ["r1", "r2", "r3", "r4", "r5"].map((id) => req(id, id));
    const { d } = setup(Object.fromEntries(five.map((q) => [q.id, [{ docs: [MASTER_ID], s: "matched" as const }]])), five);
    expect(d.kind).toBe("tailor");
  });
  it("no_tailor: even everything together misses must-haves, and names them", () => {
    const { d } = setup({ r1: [{ docs: ["po"], s: "matched" }], r2: [{ docs: ["tl"], s: "matched" }] });
    expect(d.kind).toBe("no_tailor");
    expect(d.gaps).toEqual(["C", "D"]);
    expect(d.cv_id).toBeTruthy();
  });
  it("never suggests LinkedIn, even when it's best", () => {
    const { d } = setup({ r1: [{ docs: ["li"], s: "matched" }], r2: [{ docs: ["li"], s: "matched" }], r3: [{ docs: ["li"], s: "matched" }], r4: [{ docs: ["li"], s: "matched" }] });
    expect(d.cv_id).not.toBe("li");
  });
  it("duties never decide it", () => {
    const { d } = setup({ r1: [{ docs: ["po"], s: "matched" }] }, [req("r1", "A"), req("r2", "Own the roadmap", "duty"), req("r3", "Manage risks", "duty")]);
    expect(d.kind).toBe("send");
  });
});

describe("source tags", () => {
  it("label each line with every document it's in", async () => {
    const { poolForPrompt } = await import("../src/lib/coverage");
    const pool = buildPool([{ id: "po", text: "Backlog in Jira" }, { id: "tl", text: "Backlog in Jira\nCode reviews" }], [{ n: 1, text: "Code reviews", item: "" }]);
    expect(poolForPrompt(pool)).toBe("[E1 · A,B] Backlog in Jira\n[E2 · B,M] Code reviews");
  });
});

describe("the per-CV report", () => {
  it("uses only that CV's lines, with its own line numbers", () => {
    const pool = buildPool([{ id: "po", text: "Alex\nBacklog management in Jira" }, { id: "tl", text: "Backlog management in Jira" }], undefined);
    const reqs = [req("r1", "Jira")];
    const g = groundPool(reqs, [{ req_id: "r1", evidence: [{ line: "E2", quote: "management in Jira", strength: "matched" }] }], pool);
    const rows = strengths(g.rows, docs);
    expect(matchesFor(reqs, rows, pool, "po")[0]).toMatchObject({ status: "matched", cv_lines: [2] });
    expect(matchesFor(reqs, rows, pool, "tl")[0]).toMatchObject({ status: "matched", cv_lines: [1] });
  });

  it("runs end to end on the mock model", async () => {
    const { result, cv } = await runCheckAll(getLlm("mock"), "Senior Product Owner\n- Backlog management in Jira\n- Machine learning products\n- Own the roadmap", {
      docs: [
        { id: "po", name: "Technical Product Owner", text: "Alex\nBacklog management in Jira", kind: "cv", sendable: true },
        { id: "li", name: "LinkedIn", text: "Alex\nMachine learning products", kind: "linkedin", sendable: false },
      ],
      master: [{ n: 4, text: "Built machine learning products for 8 markets", item: "Dietary suite" }],
    });
    expect(cv.id).toBe("po");
    expect(result.coverage?.docs.map((d) => d.id)).toEqual(["po", "li", MASTER_ID]);
    expect(result.prompt_version).toBe(PROMPT_VERSION);
    // Duties are kept but not matched.
    const duty = result.extract.requirements.find((q) => q.type === "duty")!;
    expect(duty.text).toMatch(/roadmap/i);
    expect(result.coverage!.rows.some((r) => r.req_id === duty.id)).toBe(false);
    expect(result.matches.some((m) => m.req_id === duty.id)).toBe(false);
    expect(result.trace.map((t) => t.step)).toContain("match (all CVs + Master)");
  });
});

describe("duties in drafts", () => {
  it("are matched with similar work in the CV and the Master, quotes checked", async () => {
    const llm = getLlm("mock");
    const cvText = "Alex\nOwned the product roadmap for a nutrition platform";
    const { result } = await runCheckAll(llm, "Product Owner\n- Backlog management in Jira\n- Own the analytics roadmap", {
      docs: [{ id: "po", name: "PO", text: cvText, kind: "cv", sendable: true }],
    });
    const d = await matchDuties(llm, result, cvText, [{ n: 3, text: "Managed risks and dependencies across teams", item: "X" }]);
    expect(d?.evidence[0]).toMatchObject({ cv_lines: [2] });
    const draft = await runDraft(llm, cvText, result, "English");
    expect(draft.trace.map((t) => t.step)).toContain("match duties");
  });
});

import { ruleVerdict } from "../src/lib/grounding";
describe("the v7 rule", () => {
  const musts = Array.from({ length: 9 }, (_, i) => req(`r${i}`, `skill ${i}`));
  const m = (id: string, status: "matched" | "partial" | "missing") => ({ req_id: id, status, cv_lines: [], quote: "", note: "", downgraded: false });
  it("allows up to a third partly covered", () => {
    expect(ruleVerdict(musts, musts.map((q, i) => m(q.id, i < 3 ? "partial" : "matched")))).toBe("apply");
    expect(ruleVerdict(musts, musts.map((q, i) => m(q.id, i < 4 ? "partial" : "matched")))).toBe("stretch");
  });
  it("skips with two missing, and ignores personal qualities", () => {
    expect(ruleVerdict(musts, musts.map((q, i) => m(q.id, i < 2 ? "missing" : "matched")))).toBe("skip");
    const withQ = [...musts, req("q1", "Deep curiosity", "must")].map((q) => (q.id === "q1" ? { ...q, type: "quality" as const } : q));
    expect(ruleVerdict(withQ as never, musts.map((q) => m(q.id, "matched")))).toBe("apply");
  });
});
