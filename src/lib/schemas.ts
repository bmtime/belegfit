import { z } from "zod";

export const Requirement = z.object({
  id: z.string(),
  text: z.string(),
  type: z.enum(["must", "nice"]),
  category: z.enum(["experience", "skill", "language", "domain", "education", "other"]),
  level: z.string().nullable().optional(),
});
export type Requirement = z.infer<typeof Requirement>;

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
};

export type DraftResult = {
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
    }),
  ),
  weak_spots: z.array(z.object({ topic: z.string(), how_to_answer: z.string() })),
  ask_them: z.array(z.string()),
});
export type Interview = z.infer<typeof Interview>;

export type InterviewResult = {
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
  error?: string;
};
