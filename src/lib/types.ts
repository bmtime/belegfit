import type { CheckResult, DraftResult, VerdictValue } from "./schemas";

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
};
