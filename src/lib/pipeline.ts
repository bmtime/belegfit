import { z } from "zod";
import { askJson, type Llm } from "./llm";
import { badLineRefs, countMatches, cvForPrompt, groundMatches, normalize, numberCv, reqKey, ruleVerdict } from "./grounding";
import { unsupportedTerms } from "./tailor";
import { groundRules, lintText, rulesFromText, type DocRole, type Master, type MasterLine, type WordingRules } from "./master";
import { buildPool, decide, groundPool, masterHintsFor, matchesFor, MASTER_ID, poolForPrompt, strengths, verdicts, type Coverage, type CoverageDoc } from "./coverage";
import { checkEdits, cvForAdjustPrompt, type AdjustEdit } from "./adjust";
import { scanInjection, type InjectionFinding } from "./injection";
import { adjustPrompt, poolMatchPrompt, tailorPrompt, docRolesPrompt, masterRulesPrompt, draftPrompt, extractPrompt, factCheckPrompt, interviewPrompt, matchPrompt, PROMPT_VERSION, reassessPrompt, verdictPrompt } from "./prompts";
import {
  DocRolesZ,
  Draft,
  Extract,
  MasterRulesZ,
  TailorZ,
  type TailorIssue,
  type TailorResult,
  FactCheck,
  Interview,
  Matches,
  PoolMatches,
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
  counts,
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

  // If everything in your Master counted: the rule's verdict with the Master's evidence added.
  const master_rule_verdict = master_hints
    ? ruleVerdict(
        requirements,
        matches.map((m) => {
          const h = master_hints![m.req_id];
          const better = h && (h.status === "matched" || m.status === "missing");
          return better ? { ...m, status: h.status } : m;
        }),
      )
    : undefined;

  return {
    extract: { ...ex.data, requirements },
    matches,
    ...(master_hints ? { master_hints } : {}),
    ...(master_rule_verdict ? { master_rule_verdict } : {}),
    verdict: ve.data,
    rule_verdict: rule,
    // The fit bar counts what you need to bring; duties are shown but not counted.
    counts: countMatches(matches.filter((m) => counts(requirements.find((r) => r.id === m.req_id) ?? { type: "must" }))),
    trace,
    prompt_version: PROMPT_VERSION,
    ...injectionField(ad),
  };
}

function injectionField(ad: string): { injection?: InjectionFinding[] } {
  const found = scanInjection(ad);
  return found.length ? { injection: found } : {};
}

export type CheckDoc = { id: string; name: string; text: string; kind: "cv" | "linkedin" | "tailored"; sendable: boolean };
const MAX_POOL = 90_000;

/**
 * Fit check v4. Job ad + all your CVs + your Career Master → one match call against everything,
 * then code works out per CV and for everything together, and decides: send, adjust, tailor or
 * don't tailor. The report is written for the CV you chose, else the one the decision names.
 * Three model calls: read the ad, match, verdict.
 */
export async function runCheckAll(
  llm: Llm,
  ad: string,
  opts: { docs: CheckDoc[]; master?: MasterLine[]; chosenId?: string },
): Promise<{ result: CheckResult; cv: CheckDoc }> {
  if (!opts.docs.length) throw new Error("Add your CV first.");
  if (!ad.trim()) throw new Error("Paste a job ad first.");
  const trace: TraceStep[] = [];
  const u0 = llm.usage ? { ...llm.usage } : null;

  const ex = await askJson(llm, { task: "extract", system: extractPrompt.system, user: extractPrompt.user(ad.slice(0, MAX_AD)) }, Extract);
  trace.push({ step: "extract", ms: ex.ms, model: ex.model, retried: ex.retried });
  const requirements = ex.data.requirements.map((r, i) => ({ ...r, id: r.id || `r${i + 1}` }));
  // Duties (what you'd do in the job) are kept and shown, but only requirements are matched here.
  // Drafts and interview prep match the duties, where they help.
  const reqs = requirements.filter(counts);
  const duties = requirements.filter((r) => r.type === "duty").map((r) => r.text);
  const qualities = requirements.filter((r) => r.type === "quality").map((r) => r.text);

  const pool = buildPool(
    opts.docs.map((d) => ({ id: d.id, text: d.text.slice(0, MAX_CV) })),
    opts.master,
  );
  let text = poolForPrompt(pool);
  if (text.length > MAX_POOL) text = text.slice(0, MAX_POOL);
  const pm = await askJson(
    llm,
    { task: "match", system: poolMatchPrompt.system, user: poolMatchPrompt.user(JSON.stringify(reqs.map(({ id, text, type, level }) => ({ id, text, type, level }))), text) },
    PoolMatches,
  );
  trace.push({ step: "match (all CVs + Master)", ms: pm.ms, model: pm.model, retried: pm.retried });

  const t0 = Date.now();
  const docs: CoverageDoc[] = [
    ...opts.docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, sendable: d.sendable })),
    ...(opts.master?.length ? [{ id: MASTER_ID, name: "Career Master", kind: "master" as const, sendable: false }] : []),
  ];
  const grounded = groundPool(reqs, pm.data.matches, pool);
  const rows = strengths(grounded.rows, docs);
  const v = verdicts(reqs, rows, docs);
  const decision = decide(reqs, rows, docs, v.byDoc, v.potential);
  const coverage: Coverage = { docs, rows, verdicts: v.byDoc, potential: v.potential, decision, rejected: grounded.rejected };
  const chosen =
    opts.docs.find((d) => d.id === opts.chosenId) ?? opts.docs.find((d) => d.id === decision.cv_id) ?? opts.docs.find((d) => d.sendable) ?? opts.docs[0];
  const matches = matchesFor(reqs, rows, pool, chosen.id);
  const rule = ruleVerdict(reqs, matches);
  trace.push({ step: "grounding check + decision", ms: Date.now() - t0, model: "code", retried: false });

  const ve = await askJson(
    llm,
    {
      task: "verdict",
      system: verdictPrompt.system,
      user: verdictPrompt.user(JSON.stringify({ job: { ...jobSummary(ex.data), duties, qualities }, evidence: evidenceList(reqs, matches), rule_verdict: rule })),
    },
    Verdict,
  );
  trace.push({ step: "verdict", ms: ve.ms, model: ve.model, retried: ve.retried });

  const master_hints = opts.master?.length ? masterHintsFor(rows, pool, chosen.id) : undefined;
  const master_rule_verdict = master_hints
    ? ruleVerdict(
        reqs,
        matches.map((m) => {
          const h = master_hints[m.req_id];
          return h && (h.status === "matched" || m.status === "missing") ? { ...m, status: h.status } : m;
        }),
      )
    : undefined;

  return {
    cv: chosen,
    result: {
      extract: { ...ex.data, requirements },
      matches,
      ...(master_hints ? { master_hints } : {}),
      ...(master_rule_verdict ? { master_rule_verdict } : {}),
      coverage,
      verdict: ve.data,
      rule_verdict: rule,
      counts: countMatches(matches),
      trace,
      prompt_version: PROMPT_VERSION,
      ...injectionField(ad),
      ...(u0 && llm.usage ? { usage: { input: llm.usage.input - u0.input, output: llm.usage.output - u0.output, calls: llm.usage.calls - u0.calls } } : {}),
    },
  };
}

/**
 * The job's duties against the CV you send and your Career Master, for the letter and interview
 * answers ("you'll own the roadmap" → "I owned the roadmap of X"). Same quote check as the fit check.
 */
export async function matchDuties(llm: Llm, check: CheckResult, cvText: string, master?: MasterLine[]) {
  const duties = check.extract.requirements.filter((r) => r.type === "duty");
  if (!duties.length) return null;
  const cvId = "cv";
  const pool = buildPool([{ id: cvId, text: cvText.slice(0, MAX_CV) }], master);
  const r = await askJson(
    llm,
    { task: "match", system: poolMatchPrompt.system, user: poolMatchPrompt.user(JSON.stringify(duties.map(({ id, text, type }) => ({ id, text, type }))), poolForPrompt(pool)) },
    PoolMatches,
  );
  const g = groundPool(duties, r.data.matches, pool);
  const evidence = g.rows
    .map((row) => {
      const q = duties.find((d) => d.id === row.req_id)!;
      const ev = row.evidence[0];
      if (!ev) return { duty: q.text, similar_work: "none found", cv_lines: [] as number[], master_lines: [] as number[] };
      const line = pool.find((l) => l.id === ev.line)!;
      return {
        duty: q.text,
        similar_work: ev.quote,
        strength: ev.strength,
        cv_lines: line.at.filter((a) => a.doc === cvId).map((a) => a.n),
        master_lines: line.at.filter((a) => a.doc === MASTER_ID).map((a) => a.n),
      };
    })
    .filter((x) => x.similar_work !== "none found");
  return { evidence, step: { step: "match duties", ms: r.ms, model: r.model, retried: r.retried } as TraceStep };
}

/** Grounded evidence → CV bullets and a letter, then a second model checks the draft against the CV. */
export async function runDraft(llm: Llm, cvText: string, check: CheckResult, language: string, master?: MasterLine[]): Promise<DraftResult> {
  const cv = numberCv(cvText.slice(0, MAX_CV));
  const trace: TraceStep[] = [];
  const masterText = master?.length ? master.map((l) => `[M${l.n}] ${l.text}`).join("\n") : "";
  const duties = await matchDuties(llm, check, cvText, master);
  if (duties) trace.push(duties.step);
  const payload = JSON.stringify({
    job: jobSummary(check.extract),
    evidence: evidenceList(check.extract.requirements, check.matches),
    ...(duties?.evidence.length ? { duty_evidence: duties.evidence } : {}),
    gaps: check.verdict.gaps,
    dont_claim: check.verdict.dont_claim,
    cv: cvForPrompt(cv),
    ...(masterText ? { career_master: masterText } : {}),
  });

  const dr = await askJson(llm, { task: "draft", system: draftPrompt.system, user: draftPrompt.user(payload, language) }, Draft);
  trace.push({ step: "draft", ms: dr.ms, model: dr.model, retried: dr.retried });

  const draftText = [...dr.data.bullets.map((b) => `- ${b.text}`), "", dr.data.letter].join("\n");
  const fc = await askJson(
    llm,
    { task: "factcheck", system: factCheckPrompt.system, user: factCheckPrompt.user(cvForPrompt(cv), draftText, masterText) },
    FactCheck,
  );
  trace.push({ step: "fact check", ms: fc.ms, model: fc.model, retried: fc.retried });

  return {
    language,
    draft: dr.data,
    factcheck: fc.data,
    // A bullet may rest on CV lines, Master lines, or both; count references that don't exist.
    bad_line_refs: dr.data.bullets.reduce((sum, b) => {
      const cvBad = b.cv_lines.filter((n) => !cv.some((l) => l.n === n)).length;
      const mBad = (b.master_lines ?? []).filter((n) => !master?.some((l) => l.n === n)).length;
      const none = b.cv_lines.length === 0 && (b.master_lines ?? []).length === 0 ? 1 : 0;
      return sum + cvBad + mBad + none;
    }, 0),
    trace,
    prompt_version: PROMPT_VERSION,
  };
}

/** Fit report → likely interview questions with answers built from the CV. One model call. */
export async function runInterview(llm: Llm, cvText: string, check: CheckResult, master?: MasterLine[]): Promise<InterviewResult> {
  const cv = numberCv(cvText.slice(0, MAX_CV));
  const duties = await matchDuties(llm, check, cvText, master);
  const payload = JSON.stringify({
    job: jobSummary(check.extract),
    evidence: evidenceList(check.extract.requirements, check.matches),
    ...(duties?.evidence.length ? { duty_evidence: duties.evidence } : {}),
    qualities: check.extract.requirements.filter((r) => r.type === "quality").map((r) => r.text),
    gaps: check.verdict.gaps,
    cv: cvForPrompt(cv),
    ...(master?.length ? { career_master: master.map((l) => `[M${l.n}] ${l.text}`).join("\n") } : {}),
  });
  const r = await askJson(llm, { task: "interview", system: interviewPrompt.system, user: interviewPrompt.user(payload) }, Interview);
  return {
    interview: r.data,
    // Questions without CV evidence are allowed here, so only count references to lines that don't exist.
    bad_line_refs: badLineRefs(
      cv.map((l) => l.n),
      r.data.questions.map((q) => q.cv_lines).filter((refs) => refs.length > 0),
    ),
    trace: [...(duties ? [duties.step] : []), { step: "interview", ms: r.ms, model: r.model, retried: r.retried }],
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
  return requirements.filter(counts).map((r) => {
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

/**
 * A CV tailored to one job, built only from your own material: the closest CV's layout, the best
 * lines from all your CVs, and facts from your Career Master. Code then checks it: every line must
 * cite real source lines, every number, tool and name must appear in your material, and your
 * wording rules must hold. Problems are listed for you to fix before using it.
 */
export async function runTailor(
  llm: Llm,
  check: CheckResult,
  base: { name: string; text: string },
  others: { name: string; text: string }[],
  master: MasterLine[],
  rules: WordingRules | null,
): Promise<TailorResult> {
  const baseLines = numberCv(base.text.slice(0, MAX_CV));
  const otherLines = others.slice(0, 6).map((cv, k) => ({ name: cv.name, lines: numberCv(cv.text.slice(0, 8000)) }));
  const src = new Map<string, string>();
  baseLines.forEach((l) => src.set(`B${l.n}`, l.text));
  otherLines.forEach((cv, k) => cv.lines.forEach((l) => src.set(`C${k + 2}-${l.n}`, l.text)));
  master.forEach((l) => src.set(`M${l.n}`, l.text));

  const payload = JSON.stringify({
    job: jobSummary(check.extract),
    requirements: evidenceList(check.extract.requirements, check.matches).map((e) => ({ requirement: e.requirement, type: e.type, status_in_base_cv: e.status })),
    base_cv: baseLines.map((l) => `[B${l.n}] ${l.text}`).join("\n"),
    other_cvs: otherLines.map((cv, k) => `CV ${k + 2} (${cv.name}):\n` + cv.lines.map((l) => `[C${k + 2}-${l.n}] ${l.text}`).join("\n")).join("\n\n"),
    career_master: master.map((l) => `[M${l.n}] ${l.text}`).join("\n"),
    wording_rules: rules ?? { avoid: [], led_only: [] },
  });
  const r = await askJson(llm, { task: "tailor", system: tailorPrompt.system, user: tailorPrompt.user(payload) }, TailorZ);

  const issues: TailorIssue[] = [];
  const allSources = [...src.values()];
  const lines = r.data.lines;
  lines.forEach((l, i) => {
    const text = l.text.trim();
    if (!text) return;
    const n = i + 1;
    const cited = l.sources.filter((id) => id !== "target");
    const unknown = cited.filter((id) => !src.has(id));
    if (unknown.length) issues.push({ line: n, text, problem: `Cites lines that don't exist: ${unknown.join(", ")}.` });
    const isHeadline = l.sources.includes("target");
    if (!cited.length && !isHeadline && !/^[\p{Lu}\s&/-]{4,}$/u.test(text)) issues.push({ line: n, text, problem: "No source given for this line." });
    const terms = unsupportedTerms(text, isHeadline ? [...allSources, check.extract.title] : allSources);
    if (terms.length) issues.push({ line: n, text, problem: `Not found in your Master or CVs: ${terms.join(", ")}.` });
  });
  const text = lines.map((l) => l.text).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  for (const x of lintText(text, rules)) issues.push({ line: 0, text: x.excerpt, problem: `Wording rule: "${x.match}". ${x.reason}` });
  // The base CV's dated roles must all still be there, unchanged.
  const out = normalize(text);
  for (const l of baseLines) {
    if (/(19|20)\d{2}/.test(l.text) && l.text.length < 90 && !out.includes(normalize(l.text))) {
      issues.push({ line: 0, text: l.text, problem: "This dated line from your CV is missing or was changed." });
    }
  }
  return { name: r.data.name, text, issues, base_cv: base.name, model: r.model, ms: r.ms };
}

const AdjustZ = z.object({
  edits: z.array(z.object({ id: z.string(), action: z.enum(["insert", "replace"]).catch("insert"), line: z.coerce.number().int(), text: z.string() })).default([]),
});

/**
 * One-click Adjust: proposes where each of the decision's lines goes in the CV and how to word it,
 * then checks every proposal in code. Returns a preview; saving is up to you.
 */
export async function runAdjust(
  llm: Llm,
  check: CheckResult,
  cv: { text: string },
  material: string[],
  rules?: WordingRules | null,
): Promise<{ edits: AdjustEdit[]; step: TraceStep }> {
  const add = check.coverage?.decision.add ?? [];
  if (!add.length) throw new Error("This job has nothing to add: the fit check didn't suggest an adjustment.");
  const payload = JSON.stringify({
    job: check.extract.title,
    cv: cvForAdjustPrompt(cv.text.slice(0, MAX_CV)),
    additions: add.map((a) => ({ id: a.req_id, requirement: a.requirement, now: a.now, line: a.text })),
    wording_rules: rules ?? { avoid: [], led_only: [] },
  });
  const r = await askJson(llm, { task: "adjust", system: adjustPrompt.system, user: adjustPrompt.user(payload) }, AdjustZ);
  const edits = checkEdits(r.data.edits, add, cv.text, material, rules);
  return { edits, step: { step: "adjust", ms: r.ms, model: r.model, retried: r.retried } };
}
