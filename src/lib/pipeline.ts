import { askJson, type Llm } from "./llm";
import { badLineRefs, countMatches, cvForPrompt, groundMatches, normalize, numberCv, reqKey, ruleVerdict } from "./grounding";
import { groundRules, rulesFromText, type DocRole, type Master, type MasterLine, type WordingRules } from "./master";
import { docRolesPrompt, masterRulesPrompt, draftPrompt, extractPrompt, factCheckPrompt, interviewPrompt, matchPrompt, PROMPT_VERSION, reassessPrompt, verdictPrompt } from "./prompts";
import {
  DocRolesZ,
  Draft,
  Extract,
  MasterRulesZ,
  FactCheck,
  Interview,
  Matches,
  Reassess,
  Verdict,
  type CheckResult,
  type DraftResult,
  type GroundedMatch,
  type InterviewResult,
  type JobFeedback,
  type MasterHint,
  type Requirement,
  type TraceStep,
} from "./schemas";

const MAX_AD = 20_000;
const MAX_CV = 20_000;

/** Job ad + CV → requirements, grounded evidence, verdict. Three model calls. */
export async function runCheck(
  llm: Llm,
  cvText: string,
  ad: string,
  opts: { extract?: Extract; master?: MasterLine[] } = {},
): Promise<CheckResult> {
  if (!cvText.trim()) throw new Error("Add your CV first.");
  if (!ad.trim() && !opts.extract) throw new Error("Paste a job ad first.");
  const cv = numberCv(cvText.slice(0, MAX_CV));
  const trace: TraceStep[] = [];

  // Comparing CVs reuses the requirements already read from the ad, so every CV is judged on the same list.
  let ex: { data: Extract };
  if (opts.extract) {
    ex = { data: opts.extract };
  } else {
    const r = await askJson(
      llm,
      { task: "extract", system: extractPrompt.system, user: extractPrompt.user(ad.slice(0, MAX_AD)) },
      Extract,
    );
    trace.push({ step: "extract", ms: r.ms, model: r.model, retried: r.retried });
    ex = r;
  }
  const requirements = ex.data.requirements.map((r, i) => ({ ...r, id: r.id || `r${i + 1}` }));

  const ma = await askJson(
    llm,
    {
      task: "match",
      system: matchPrompt.system,
      user: matchPrompt.user(
        JSON.stringify(requirements.map(({ id, text, type, level }) => ({ id, text, type, level }))),
        cvForPrompt(cv),
      ),
    },
    Matches,
  );
  trace.push({ step: "match", ms: ma.ms, model: ma.model, retried: ma.retried });

  const t0 = Date.now();
  const matches = groundMatches(requirements, ma.data.matches, cv);
  const rule = ruleVerdict(requirements, matches);
  trace.push({ step: "grounding check", ms: Date.now() - t0, model: "code", retried: false });

  const ve = await askJson(
    llm,
    {
      task: "verdict",
      system: verdictPrompt.system,
      user: verdictPrompt.user(JSON.stringify({ job: jobSummary(ex.data), evidence: evidenceList(requirements, matches), rule_verdict: rule })),
    },
    Verdict,
  );
  trace.push({ step: "verdict", ms: ve.ms, model: ve.model, retried: ve.retried });

  // Career Master: for requirements this CV doesn't fully cover, look for evidence in the Master.
  let master_hints: CheckResult["master_hints"];
  const gaps = requirements.filter((q) => matches.find((m) => m.req_id === q.id)?.status !== "matched");
  if (opts.master?.length && gaps.length) {
    const mm = await matchMaster(llm, gaps, opts.master);
    trace.push({ step: "career master", ms: mm.ms, model: mm.model, retried: mm.retried });
    master_hints = {};
    for (const [id, h] of Object.entries(mm.hints)) {
      const cvStatus = matches.find((m) => m.req_id === id)?.status;
      // Only worth showing if the Master does better than the CV.
      if (h.status === "partial" && cvStatus === "partial") continue;
      master_hints[id] = h;
    }
  }

  return {
    extract: { ...ex.data, requirements },
    matches,
    ...(master_hints ? { master_hints } : {}),
    verdict: ve.data,
    rule_verdict: rule,
    counts: countMatches(matches),
    trace,
    prompt_version: PROMPT_VERSION,
  };
}

/** Grounded evidence → CV bullets and a letter, then a second model checks the draft against the CV. */
export async function runDraft(llm: Llm, cvText: string, check: CheckResult, language: string): Promise<DraftResult> {
  const cv = numberCv(cvText.slice(0, MAX_CV));
  const trace: TraceStep[] = [];
  const payload = JSON.stringify({
    job: jobSummary(check.extract),
    evidence: evidenceList(check.extract.requirements, check.matches),
    gaps: check.verdict.gaps,
    dont_claim: check.verdict.dont_claim,
    cv: cvForPrompt(cv),
  });

  const dr = await askJson(llm, { task: "draft", system: draftPrompt.system, user: draftPrompt.user(payload, language) }, Draft);
  trace.push({ step: "draft", ms: dr.ms, model: dr.model, retried: dr.retried });

  const draftText = [...dr.data.bullets.map((b) => `- ${b.text}`), "", dr.data.letter].join("\n");
  const fc = await askJson(
    llm,
    { task: "factcheck", system: factCheckPrompt.system, user: factCheckPrompt.user(cvForPrompt(cv), draftText) },
    FactCheck,
  );
  trace.push({ step: "fact check", ms: fc.ms, model: fc.model, retried: fc.retried });

  return {
    language,
    draft: dr.data,
    factcheck: fc.data,
    bad_line_refs: badLineRefs(
      cv.map((l) => l.n),
      dr.data.bullets.map((b) => b.cv_lines),
    ),
    trace,
    prompt_version: PROMPT_VERSION,
  };
}

/** Fit report → likely interview questions with answers built from the CV. One model call. */
export async function runInterview(llm: Llm, cvText: string, check: CheckResult): Promise<InterviewResult> {
  const cv = numberCv(cvText.slice(0, MAX_CV));
  const payload = JSON.stringify({
    job: jobSummary(check.extract),
    evidence: evidenceList(check.extract.requirements, check.matches),
    gaps: check.verdict.gaps,
    cv: cvForPrompt(cv),
  });
  const r = await askJson(llm, { task: "interview", system: interviewPrompt.system, user: interviewPrompt.user(payload) }, Interview);
  return {
    interview: r.data,
    // Questions without CV evidence are allowed here, so only count references to lines that don't exist.
    bad_line_refs: badLineRefs(
      cv.map((l) => l.n),
      r.data.questions.map((q) => q.cv_lines).filter((refs) => refs.length > 0),
    ),
    trace: [{ step: "interview", ms: r.ms, model: r.model, retried: r.retried }],
    prompt_version: PROMPT_VERSION,
  };
}

/** The verdict again, with the candidate's notes on requirements. One model call. */
export async function runReassess(llm: Llm, check: CheckResult, feedback: JobFeedback, master?: MasterLine[]) {
  const notes = check.extract.requirements
    .map((r) => ({ r, f: feedback.rows[reqKey(r.text)] }))
    .filter((x) => x.f && (x.f.comment.trim() || x.f.status))
    .map(({ r, f }) => ({
      req_id: r.id,
      requirement: r.text,
      note: f!.comment.trim(),
      status_candidate_says: f!.status,
      // A status the candidate set themselves is final for that row.
      fixed_by_candidate: f!.mode === "manual",
    }));
  if (notes.length === 0) throw new Error("Add a note to at least one requirement first.");
  // Your Career Master often has what the CV leaves out: look there for the rows you noted.
  let masterHints: Record<string, MasterHint> = {};
  let masterMs = 0;
  if (master?.length) {
    const noted = check.extract.requirements.filter((q) => notes.some((n) => n.req_id === q.id));
    const mm = await matchMaster(llm, noted, master);
    masterHints = mm.hints;
    masterMs = mm.ms;
  }
  const career_master_evidence = Object.entries(masterHints).map(([req_id, h]) => ({ req_id, status: h.status, quote: h.quote, from: h.item }));
  const r = await askJson(
    llm,
    {
      task: "verdict",
      system: reassessPrompt.system,
      user: reassessPrompt.user(
        JSON.stringify({
          job: jobSummary(check.extract),
          evidence: evidenceList(check.extract.requirements, check.matches),
          candidate_notes: notes,
          ...(career_master_evidence.length ? { career_master_evidence } : {}),
          rule_verdict: check.rule_verdict,
        }),
      ),
    },
    Reassess,
  );
  const { rows, ...verdict } = r.data;
  const noted = new Set(notes.map((n) => n.req_id));
  return {
    verdict,
    rows: rows.filter((x) => noted.has(x.req_id)),
    ...(Object.keys(masterHints).length ? { master: masterHints } : {}),
    at: new Date().toISOString(),
    model: r.model,
    prompt_version: PROMPT_VERSION,
    ms: r.ms + masterMs,
  };
}

function jobSummary(e: Extract) {
  return { title: e.title, company: e.company, location: e.location, seniority: e.seniority };
}

function evidenceList(requirements: Extract["requirements"], matches: GroundedMatch[]) {
  const byId = new Map(matches.map((m) => [m.req_id, m]));
  return requirements.map((r) => {
    const m = byId.get(r.id);
    return {
      requirement: r.text,
      type: r.type,
      level: r.level ?? null,
      status: m?.status ?? "missing",
      cv_lines: m?.cv_lines ?? [],
      quote: m?.quote ?? "",
    };
  });
}

/** Wording rules from the Master's notes. The AI proposes, code keeps only phrases found in the notes. */
export async function runMasterRules(llm: Llm, m: Master, masterText: string): Promise<{ rules: WordingRules; by: "ai" | "rules" }> {
  const notes = [...m.items.flatMap((i) => i.careful.map((c) => `${i.title}: ${c}`)), ...m.rules].join("\n");
  const fallback = rulesFromText(m);
  if (!notes.trim()) return { rules: fallback, by: "rules" };
  try {
    const r = await askJson(llm, { task: "master-rules", system: masterRulesPrompt.system, user: masterRulesPrompt.user(notes) }, MasterRulesZ);
    const ai = groundRules({ avoid: r.data.avoid.map((a) => ({ ...a, instead: a.instead || undefined })), led_only: r.data.led_only }, masterText);
    // Keep anything the simple reader found that the AI missed.
    const merged = groundRules({ avoid: [...ai.avoid, ...fallback.avoid], led_only: ai.led_only.length ? ai.led_only : fallback.led_only }, masterText);
    return { rules: merged, by: "ai" };
  } catch {
    return { rules: fallback, by: "rules" };
  }
}

/** Jobs and schools in one CV, for the consistency check. Values must appear in the CV. */
export async function runDocRoles(llm: Llm, cvText: string): Promise<{ roles: DocRole[]; schools: string[]; model: string }> {
  const r = await askJson(llm, { task: "doc-roles", system: docRolesPrompt.system, user: docRolesPrompt.user(cvText.slice(0, MAX_CV)) }, DocRolesZ);
  const t = normalize(cvText);
  const inCv = (v: string) => !!v && t.includes(normalize(v));
  const roles = r.data.roles
    .filter((x) => inCv(x.title) && inCv(x.org))
    .map((x) => ({ ...x, start: inCv(x.start) ? x.start : "", end: inCv(x.end) || /present/i.test(x.end) ? x.end : "" }));
  return { roles, schools: r.data.schools.filter(inCv), model: r.model };
}

/** Evidence for some requirements from the Career Master, with the same grounding check as the CV. */
export async function matchMaster(llm: Llm, reqs: Requirement[], master: MasterLine[]) {
  const mh = await askJson(
    llm,
    {
      task: "match",
      system: matchPrompt.system,
      user: matchPrompt.user(
        JSON.stringify(reqs.map(({ id, text, type, level }) => ({ id, text, type, level }))),
        master.map((l) => `[${l.n}] ${l.text}`).join("\n"),
      ),
    },
    Matches,
  );
  const grounded = groundMatches(reqs, mh.data.matches, master.map((l) => ({ n: l.n, text: l.text })));
  const hints: Record<string, MasterHint> = {};
  for (const g of grounded) {
    if (g.status === "missing") continue;
    const line = g.cv_lines[0];
    hints[g.req_id] = { status: g.status as "matched" | "partial", quote: g.quote, line, item: master.find((l) => l.n === line)?.item ?? "", note: g.note };
  }
  return { hints, ms: mh.ms, model: mh.model, retried: mh.retried };
}
