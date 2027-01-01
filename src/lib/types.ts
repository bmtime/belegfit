import type { CheckResult, CvComparison, DraftResult, InterviewResult, JobFeedback, VerdictValue } from "./schemas";

export type JobStatus = "saved" | "applied" | "interview" | "rejected" | "offer" | "skipped";
export const STATUSES: JobStatus[] = ["saved", "applied", "interview", "rejected", "offer", "skipped"];

export type Job = {
  id: string;
  created_at: string;
  ad: string;
  url: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  check_result: CheckResult | null;
  agent_verdict: VerdictValue | null;
  rule_verdict: VerdictValue | null;
  draft_result: DraftResult | null;
  my_verdict: VerdictValue | null;
  my_reason: string | null;
  status: JobStatus;
  model: string | null;
  prompt_version: string | null;
  // From migration 002; undefined until it has been run.
  applied_at?: string | null;
  follow_up_at?: string | null;
  notes?: string | null;
  interview_result?: InterviewResult | null;
  // From migration 003.
  cv_id?: string | null;
  cv_name?: string | null;
  cv_compare?: CvComparison | null;
  // From migration 004.
  feedback?: JobFeedback | null;
};

export type Cv = {
  id: string;
  name: string;
  text: string;
  is_default: boolean;
  updated_at: string;
  // From migration 006; undefined until it has been run.
  file_path?: string | null;
  file_name?: string | null;
  file_type?: string | null;
};

export type Run = {
  id: string;
  job_id: string;
  created_at: string;
  kind: "check" | "draft" | "interview";
  model: string | null;
  prompt_version: string | null;
  agent_verdict: VerdictValue | null;
  total_ms: number | null;
  /** From the saved result, for Evals. */
  decision?: string | null;
  usage?: { input: number; output: number; calls: number } | null;
  rejected?: string | null;
  comparison?: string | null;
};
