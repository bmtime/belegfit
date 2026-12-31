import { askJson, type Llm } from "./llm";
import { badLineRefs, countMatches, cvForPrompt, groundMatches, numberCv, reqKey, ruleVerdict } from "./grounding";
import { draftPrompt, extractPrompt, factCheckPrompt, interviewPrompt, matchPrompt, PROMPT_VERSION, reassessPrompt, verdictPrompt } from "./prompts";
import {
  Draft,
  Extract,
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
  type TraceStep,
} from "./schemas";

const MAX_AD = 20_000;
const MAX_CV = 20_000;

/** Job ad + CV → requirements, grounded evidence, verdict. Three model calls. */
export async function runCheck(
  llm: Llm,
  cvText: string,
  ad: string,
  opts: { extract?: Extract } = {},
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

  return {
    extract: { ...ex.data, requirements },
    matches,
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
export async function runReassess(llm: Llm, check: CheckResult, feedback: JobFeedback) {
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
    at: new Date().toISOString(),
    model: r.model,
    prompt_version: PROMPT_VERSION,
    ms: r.ms,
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
