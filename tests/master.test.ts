import { describe, expect, it } from "vitest";
import { compareRoles, compareSchools, confirmList, groundRules, lintText, parseMaster, rulesFromText, shortNames, usableLines } from "../src/lib/master";
import { getLlm } from "../src/lib/llm";
import { runCheck, runMasterRules } from "../src/lib/pipeline";

// Made-up, laid out like a Career Master exported from Word (one paragraph per line).
const MASTER = `Alex Example

Career Master - full work inventory

INTERNAL SOURCE DOCUMENT - not for submission.

EMPLOYMENT AT A GLANCE

Period

Title

Employer / team

Notes

Jan 2023 - present

Senior Engineer

Acme Research, Data team

Current title.

May 2011 - Sep 2012

Support Consultant

Globex, Thailand

Finance software.

ACME - PROJECTS AND TASKS

1. Crop planning optimizer  2024 - present | internal codename: do not name

Your role: Led end-to-end delivery. Owned architecture and deployment.

Multi-objective optimization of cost and yield.

Best for: Tech Lead, AI Engineer

Careful: Never use the internal name or the title 'Stream Lead'. Write 'Led end-to-end delivery for a crop planning optimizer'.

2. Research assistant  2024 - 2025

Your role: Built it from concept to deployment.

RAG and LLM integration with local models. CONFIRM the backend (FastAPI or Django).

Careful: Never name the tool (FieldPredict). It has no recommendation engine.

EARLIER ROLES

Globex - Support Consultant  May 2011 - Sep 2012

Root-cause analysis for finance software.

EDUCATION AND LANGUAGES

MSc Informatics - Example University, 2012 - 2015.

Exchange year - University of Electro-Communications, Tokyo.

SKILLS MASTER LIST

Area

Items

AI / ML

LLM integration, RAG, optimization

Backend

Python, FastAPI

WORDING RULES (from your corrections)

'Led' only for: the crop optimizer and the Research Suite.

No '10+ years'. No 'clinicians'.`;

describe("Career Master", () => {
  const m = parseMaster(MASTER);

  it("reads jobs, projects, skills, education and rules", () => {
    expect(m.employment.map((j) => j.title)).toEqual(["Senior Engineer", "Support Consultant"]);
    expect(m.items.map((i) => i.title)).toEqual(["Crop planning optimizer", "Research assistant", "Support Consultant"]);
    expect(m.items[0].role?.text).toMatch(/^Led end-to-end/);
    expect(m.items[0].bestFor).toEqual(["Tech Lead", "AI Engineer"]);
    expect(m.items[2].org).toBe("Globex");
    expect(m.skills.map((s) => s.area)).toEqual(["AI / ML", "Backend"]);
    expect(m.education).toHaveLength(2);
    expect(m.rules).toHaveLength(2);
  });

  it("holds back CONFIRM points and never offers Careful notes", () => {
    expect(confirmList(m).map((c) => c.where)).toEqual(["Research assistant"]);
    const before = usableLines(m).map((l) => l.text).join("\n");
    expect(before).not.toMatch(/RAG and LLM|Careful|Stream Lead|FieldPredict|Best for/);
    const after = usableLines(m, [confirmList(m)[0].id]).map((l) => l.text).join("\n");
    expect(after).toContain("RAG and LLM integration with local models.");
    expect(after).not.toMatch(/CONFIRM/);
  });

  it("turns notes into rules, and keeps only phrases that are really in the Master", () => {
    const r = rulesFromText(m);
    expect(r.avoid.map((a) => a.phrase)).toEqual(["Stream Lead", "FieldPredict", "10+ years", "clinicians"]);
    expect(r.led_only).toEqual(["crop", "Research"]);
    expect(groundRules({ avoid: [{ phrase: "invented thing", reason: "" }, ...r.avoid], led_only: ["nowhere", "crop"] }, MASTER)).toEqual({
      avoid: r.avoid,
      led_only: ["crop"],
    });
  });

  it("checks drafts against the rules in code", () => {
    const rules = rulesFromText(m);
    const text = "I led the crop planning work. I also led a data migration. 10+ years in FieldPredict and work with clinicians.";
    const issues = lintText(text, rules);
    expect(issues.map((i) => `${i.kind}:${i.match}`)).toEqual(["avoid:FieldPredict", "avoid:10+ years", "avoid:clinicians", "led:led"]);
    expect(issues.find((i) => i.kind === "led")?.excerpt).toBe("I also led a data migration.");
    expect(lintText("Built the Stream Leader dashboard", rules)).toEqual([]); // whole words only
  });

  it("finds differences in dates, titles and schools", () => {
    const issues = compareRoles(
      "LinkedIn",
      [
        { org: "Globex", title: "Support Consultant", start: "May 2011", end: "July 2012" },
        { org: "Acme Research", title: "Lead Engineer", start: "January 2023", end: "Present" },
        { org: "Initech", title: "Intern", start: "2006", end: "2006" },
      ],
      m,
    );
    expect(issues.map((i) => i.kind)).toEqual(["dates", "title", "missing"]);
    expect(issues[0].master_value).toBe("May 2011 - Sep 2012");
    expect(compareSchools("LinkedIn", ["Tokyo University of Electronic and Communication"], m)[0]?.kind).toBe("school");
  });

  it("proposes rules with the offline model and shows Master evidence in a fit check", async () => {
    const llm = getLlm("mock");
    const { rules } = await runMasterRules(llm, m, MASTER);
    expect(rules.avoid.length).toBeGreaterThan(0);
    const cv = "Alex Example\nSenior Engineer at Acme Research\nBuilt web apps in Python";
    const ad = "Optimization Engineer\n- Experience with multi-objective optimization\n- Python";
    const r = await runCheck(llm, cv, ad, { master: usableLines(m) });
    const hint = Object.values(r.master_hints ?? {})[0];
    expect(hint?.quote).toMatch(/optimization/i);
    expect(r.trace.some((t) => t.step === "career master")).toBe(true);
  });

  it("names several uploaded CVs by what's different in their file names", () => {
    expect(shortNames(["Alex_Example_CV_AI_Engineer_2026", "Alex_Example_CV_Tech_Lead_2026", "Alex_Example_CV_Technical_Product_Owner_2026"])).toEqual([
      "AI Engineer",
      "Tech Lead",
      "Technical Product Owner",
    ]);
  });
});

describe("quick CV fit", async () => {
  const { quickFit, suggestCv } = await import("../src/lib/cv-fit");
  const reqs = [
    { id: "r1", text: "Experience with multi-objective optimization", type: "must" as const, category: "skill" as const },
    { id: "r2", text: "Stakeholder workshops", type: "nice" as const, category: "skill" as const },
  ];
  const a = { id: "a", name: "Optimizer CV", text: "Built multi-objective optimization models.\nRan stakeholder workshops." };
  const b = { id: "b", name: "Other CV", text: "Built web apps in Python." };
  it("scores CVs by the requirements they mention", () => {
    expect(quickFit(reqs, a.text).covered).toBe(2);
    expect(quickFit(reqs, b.text).covered).toBe(0);
  });
  it("suggests a clearly better CV, or the best one when the CV used was deleted", () => {
    expect(suggestCv(reqs, [a, b], "b")?.cv.name).toBe("Optimizer CV");
    expect(suggestCv(reqs, [a, b], "a")).toBeNull();
    expect(suggestCv(reqs, [a, b], null)?.cv.name).toBe("Optimizer CV");
  });
});

describe("re-check with notes uses the Career Master", async () => {
  const { runCheck, runReassess } = await import("../src/lib/pipeline");
  const { getLlm } = await import("../src/lib/llm");
  const { parseMaster, usableLines } = await import("../src/lib/master");
  const { reqKey } = await import("../src/lib/grounding");
  it("finds grounded Master evidence for the rows you noted", async () => {
    const llm = getLlm("mock");
    const cv = "Alex Example\nBuilt web apps with Ruby and Node.js";
    const ad = "Engineer\n- Multi-objective optimization of cost and yield";
    const check = await runCheck(llm, cv, ad); // no Master: like an older report
    const q = check.extract.requirements[0];
    const feedback = { rows: { [reqKey(q.text)]: { req_text: q.text, comment: "I did this at Acme", status: null, mode: "ai" as const, at: "" } } };
    const master = usableLines(parseMaster(MASTER));
    const r = await runReassess(llm, check, feedback, master);
    expect(r.master?.[q.id]?.quote).toMatch(/optimization/i);
  });
});

describe("tailored CV", async () => {
  const { runCheck, runTailor } = await import("../src/lib/pipeline");
  const { getLlm } = await import("../src/lib/llm");
  const { parseMaster, usableLines, rulesFromText } = await import("../src/lib/master");
  const { unsupportedTerms, specificTerms } = await import("../src/lib/tailor");

  it("finds specific terms and flags the ones not in your material", () => {
    expect(specificTerms("Built RAG with FastAPI and Node.js for 8 markets.")).toEqual(expect.arrayContaining(["RAG", "FastAPI", "Node.js", "8"]));
    expect(unsupportedTerms("Built RAG with FastAPI and Kubernetes for 12 markets.", ["RAG and LLM integration", "Python, FastAPI", "8 markets"])).toEqual(["Kubernetes", "12"]);
    expect(unsupportedTerms("Built REST APIs.", ["REST API design"])).toEqual([]);
  });

  it("builds from the base CV, checks sources, and adds a Master-aware verdict to checks", async () => {
    const llm = getLlm("mock");
    const m = parseMaster(MASTER);
    const cv = "Alex Example\nEngineer\nalex@example.com\nEXPERIENCE\nSenior Engineer  Jan 2023 – Present\nBuilt web apps with Ruby\nSupport Consultant  May 2011 – Sep 2012\nRoot-cause analysis\nEDUCATION\nMSc Informatics\nLANGUAGES\nEnglish";
    const check = await runCheck(llm, cv, "Engineer\n- Multi-objective optimization\n- Python", { master: usableLines(m) });
    expect(check.master_rule_verdict).toBeDefined();
    const t = await runTailor(llm, check, { name: "Base", text: cv }, [], usableLines(m), rulesFromText(m));
    expect(t.text.split("\n")[1]).toBe("Target role | Tailored");
    expect(t.text).toContain("Senior Engineer  Jan 2023 – Present");
    expect(t.issues.filter((x) => /missing or was changed/.test(x.problem))).toEqual([]);
  });
});

describe("starting CV for a tailored CV", async () => {
  const { pickBaseCv } = await import("../src/lib/cv-fit");
  const reqs = [{ id: "r1", text: "Multi-objective optimization", type: "must" as const, category: "skill" as const }];
  const cvs = [
    { id: "li", name: "LinkedIn", text: "Multi-objective optimization everywhere" },
    { id: "a", name: "AI Engineer", text: "Built multi-objective optimization models" },
    { id: "b", name: "Technical Product Owner", text: "Backlog management" },
    { id: "t", name: "Solution Owner (tailored)", text: "Multi-objective optimization" },
  ];
  it("prefers Compare my CVs, then the closest role CV, and skips LinkedIn and tailored CVs", () => {
    expect(pickBaseCv(reqs, cvs)?.cv.id).toBe("a");
    const compare = { results: [{ cv_id: "b", verdict: "apply" as const, counts: { matched: 3, partial: 0 } }, { cv_id: "a", verdict: "stretch" as const, counts: { matched: 5, partial: 0 } }] };
    expect(pickBaseCv(reqs, cvs, compare)).toMatchObject({ cv: { id: "b" }, why: "best in Compare my CVs" });
    expect(pickBaseCv(reqs, [cvs[0]])?.cv.id).toBe("li");
  });
});

import { planRechecks } from "../src/lib/cv-fit";
describe("planning re-checks", () => {
  const reqs = [{ id: "r1", text: "Backlog management in Jira", type: "must" as const }, { id: "r2", text: "Machine learning products", type: "nice" as const }];
  const cvs = [
    { id: "po", name: "Technical Product Owner", text: "Backlog management in Jira, machine learning products" },
    { id: "se", name: "Solutions Engineer", text: "Workshops with partners" },
    { id: "li", name: "LinkedIn", text: "Backlog management in Jira, machine learning products" },
  ];
  const job = (o: object) => ({ id: "j", status: "saved", cv_id: "po", check_result: { extract: { requirements: reqs }, trace: [{ step: "career master" }] }, ...o }) as never;
  it("leaves a good, current report alone", () => {
    expect(planRechecks([job({})], cvs, true)[0]).toMatchObject({ pick: false, reasons: [] });
  });
  it("suggests a closer CV, never LinkedIn", () => {
    const p = planRechecks([job({ cv_id: "se" })], cvs, true)[0];
    expect(p.cv.id).toBe("po");
    expect(p.pick).toBe(true);
  });
  it("flags a deleted CV and a report without the Master, but doesn't tick closed jobs", () => {
    const p = planRechecks([job({ cv_id: "gone", status: "rejected", check_result: { extract: { requirements: reqs }, trace: [] } })], cvs, true)[0];
    expect(p.reasons).toEqual(["its CV was deleted", "made without your Career Master"]);
    expect(p.pick).toBe(false);
  });
  it("flags reports from an older fit check", () => {
    const p = planRechecks([job({ check_result: { extract: { requirements: reqs }, trace: [{ step: "career master" }], prompt_version: "v2" } })], cvs, true, "v3")[0];
    expect(p.reasons).toEqual(["made with an older fit check"]);
    expect(p.cv.id).toBe("po");
  });
  it("keeps the same CV when only the Master is missing", () => {
    const p = planRechecks([job({ check_result: { extract: { requirements: reqs }, trace: [] } })], cvs, true)[0];
    expect(p.cv.id).toBe("po");
    expect(p.reasons).toEqual(["made without your Career Master"]);
  });
});

import { ruleVerdict } from "../src/lib/grounding";
describe("duties", () => {
  it("don't decide the rule verdict", () => {
    const reqs = [
      { id: "r1", text: "Backlog management in Jira", type: "must" as const, category: "skill" as const, level: null, source: "" },
      { id: "r2", text: "Support budget planning", type: "duty" as const, category: "other" as const, level: null, source: "" },
      { id: "r3", text: "Manage risks and dependencies", type: "duty" as const, category: "other" as const, level: null, source: "" },
    ];
    const m = (id: string, status: "matched" | "missing") => ({ req_id: id, status, cv_lines: [], quote: "", note: "", downgraded: false }) as never;
    expect(ruleVerdict(reqs as never, [m("r1", "matched"), m("r2", "missing"), m("r3", "missing")])).toBe("apply");
  });
});
