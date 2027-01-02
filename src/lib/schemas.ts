import { z } from "zod";

export const Requirement = z.object({
  id: z.string(),
  text: z.string(),
  type: z.enum(["must", "nice", "duty", "quality"]),
  category: z.enum(["experience", "skill", "language", "domain", "education", "other"]),
  level: z.string().nullable().optional(),
  /** The ad's own words for this requirement, copied as written. Older checks don't have it. */
  source: z.string().nullable().optional(),
});
export type Requirement = z.infer<typeof Requirement>;
/** Only must-haves and nice-to-haves are matched in the fit check and decide the verdict. Duties and personal qualities are shown, and used in drafts and interview prep. */
export const counts = (r: { type: string }) => r.type === "must" || r.type === "nice";

export const Extract = z.object({
  title: z.string(),
  company: z.string(),
  location: z.string(),
  ad_language: z.string(),
  seniority: z.string(),
  requirements: z.array(Requirement).min(1),
});
export type Extract = z.infer<typeof Extract>;

export const Match = z.object({
  req_id: z.string(),
  status: z.enum(["matched", "partial", "missing"]),
  cv_lines: z.array(z.number().int()),
  quote: z.string(),
  note: z.string(),
});
export const Matches = z.object({ matches: z.array(Match) });
export const PoolMatches = z.object({
  matches: z.array(
    z.object({
      req_id: z.string(),
      evidence: z.array(z.object({ line: z.string(), quote: z.string(), strength: z.enum(["matched", "partial"]) })).default([]),
      note: z.string().default(""),
    }),
  ),
});
export type Match = z.infer<typeof Match>;

/** A match after the grounding check in code. */
export type GroundedMatch = Match & { downgraded: boolean };

export const VerdictEnum = z.enum(["apply", "stretch", "skip"]);
export type VerdictValue = z.infer<typeof VerdictEnum>;

export const Verdict = z.object({
  verdict: VerdictEnum,
  confidence: z.number().min(0).max(1),
  summary: z.string(),
  strengths: z.array(z.string()),
  gaps: z.array(z.string()),
  dont_claim: z.array(z.string()),
  questions_to_ask: z.array(z.string()),
});
export type Verdict = z.infer<typeof Verdict>;

export const Draft = z.object({
  bullets: z.array(
    z.object({
      text: z.string(),
      cv_lines: z.array(z.number().int()),
      master_lines: z.array(z.number().int()).optional().default([]),
      targets: z.string(),
    }),
  ),
  letter: z.string(),
});
export type Draft = z.infer<typeof Draft>;

export const FactCheck = z.object({
  unsupported: z.array(z.object({ claim: z.string(), reason: z.string() })),
});
export type FactCheck = z.infer<typeof FactCheck>;

export type TraceStep = { step: string; ms: number; model: string; retried: boolean };

export type CheckResult = {
  extract: Extract;
  matches: GroundedMatch[];
  verdict: Verdict;
  rule_verdict: VerdictValue;
  counts: { matched: number; partial: number; missing: number; downgraded: number };
  trace: TraceStep[];
  prompt_version: string;
  /** Per requirement id: what your Career Master covers that the chosen CV doesn't. */
  master_hints?: Record<string, MasterHint>;
  /** The simple rule's verdict if everything in your Master counted, not just this CV. */
  master_rule_verdict?: VerdictValue;
  /** v4: how each CV, your Career Master and everything together cover this job, and what to do. */
  coverage?: import("./coverage").Coverage;
  /** Tokens this check used, where the provider reports them. */
  usage?: { input: number; output: number; calls: number };
  /** Set on runs made by Evals' model comparison: the job itself wasn't changed. */
  comparison?: boolean;
  /** Text in the ad that looks aimed at an AI rather than a person (checked in code). */
  injection?: import("./injection").InjectionFinding[];
};

export type Lint = { kind: "avoid" | "led"; match: string; reason: string; instead?: string; excerpt: string; where: string };

export type DraftResult = {
  /** Your Career Master's wording rules, checked in code. */
  lint?: Lint[];
  language: string;
  draft: Draft;
  factcheck: FactCheck;
  bad_line_refs: number;
  trace: TraceStep[];
  prompt_version: string;
};

export const Interview = z.object({
  questions: z.array(
    z.object({
      question: z.string(),
      why: z.string(),
      answer_outline: z.array(z.string()),
      cv_lines: z.array(z.number().int()),
      master_lines: z.array(z.number().int()).optional().default([]),
    }),
  ),
  weak_spots: z.array(z.object({ topic: z.string(), how_to_answer: z.string() })),
  ask_them: z.array(z.string()),
});
export type Interview = z.infer<typeof Interview>;

export type InterviewResult = {
  lint?: Lint[];
  interview: Interview;
  bad_line_refs: number;
  trace: TraceStep[];
  prompt_version: string;
};

export type CvComparison = {
  at: string;
  model: string;
  results: {
    cv_id: string;
    cv_name: string;
    verdict: VerdictValue;
    rule_verdict: VerdictValue;
    summary: string;
    counts: { matched: number; partial: number; missing: number; downgraded: number };
    must_missing: string[];
  }[];
  /** Requirements none of your CVs covers fully but your Career Master does (grounded). */
  master_covers?: { req_id: string; requirement: string; type: "must" | "nice" | "duty" | "quality"; quote: string; item: string }[];
  error?: string;
};

export type MatchStatus = "matched" | "partial" | "missing";

/** Your note on one requirement. Keyed by the requirement's text, so it survives a re-run. */
export type RowFeedback = {
  req_text: string;
  comment: string;
  status: MatchStatus | null;
  /** "ai": the AI re-checks with the note. "manual": your status is used as it is. */
  mode?: "ai" | "manual";
  at: string;
  /** Set when you added this note to your Career Master: the point as saved, and where. */
  in_master?: { text: string; item: string; at: string; version?: number } | null;
};

export type JobFeedback = {
  rows: Record<string, RowFeedback>;
  /** CVs tailored for this job. They count only in this job's checks. */
  tailored_cv_ids?: string[];
  /** Jobs you said are not the same job as this one, so they aren't flagged as duplicates. */
  distinct_from?: string[];
  /** A second verdict that takes your notes into account. The agent's own verdict is kept for evals. */
  reassessed?: {
    verdict: Verdict;
    rows: { req_id: string; status: MatchStatus; reason: string }[];
    /** Evidence found in your Career Master for the rows you noted (grounded). */
    master?: Record<string, MasterHint>;
    at: string;
    model: string;
    prompt_version: string;
  } | null;
};

export const Reassess = Verdict.extend({
  rows: z.array(z.object({ req_id: z.string(), status: z.enum(["matched", "partial", "missing"]), reason: z.string() })),
});

export const MasterRulesZ = z.object({
  avoid: z.array(z.object({ phrase: z.string(), reason: z.string(), instead: z.string().optional().default("") })),
  led_only: z.array(z.string()).default([]),
});
export const DocRolesZ = z.object({
  roles: z.array(z.object({ org: z.string(), title: z.string(), start: z.string().default(""), end: z.string().default("") })),
  schools: z.array(z.string()).default([]),
});

export type MasterHint = { status: "matched" | "partial"; quote: string; line: number; item: string; note: string };

export const TailorZ = z.object({
  name: z.string().default("Tailored CV"),
  lines: z.array(z.object({ text: z.string(), sources: z.array(z.string()).default([]) })).min(10),
});

export type TailorIssue = { line: number; text: string; problem: string };
export type TailorResult = { name: string; text: string; issues: TailorIssue[]; base_cv: string; model: string; ms: number };
