import type { SupabaseClient } from "@supabase/supabase-js";
import type { TraceStep, VerdictValue } from "./schemas";

export const MIGRATION_HINT =
  "This needs a small database update. In Supabase, open SQL Editor and run the files in supabase/migrations/ from the repo that you haven't run yet (002, 003 and 004).";

/** True when Supabase says a table or column doesn't exist yet. */
export function isMissingSchema(message: string | undefined): boolean {
  return !!message && /does not exist|could not find the .* (column|table)|schema cache/i.test(message);
}

export function friendlyDbError(message: string): string {
  return isMissingSchema(message) ? MIGRATION_HINT : message;
}

/**
 * Keeps a copy of every model run. Best effort: before migration 002 the
 * table doesn't exist, and the app should still work.
 */
export async function saveRun(
  db: SupabaseClient,
  run: {
    job_id: string;
    kind: "check" | "draft" | "interview";
    model: string;
    prompt_version: string;
    agent_verdict?: VerdictValue | null;
    trace: TraceStep[];
    result: unknown;
  },
): Promise<void> {
  const total_ms = run.trace.reduce((s, t) => s + t.ms, 0);
  const { error } = await db.from("runs").insert({
    job_id: run.job_id,
    kind: run.kind,
    model: run.model,
    prompt_version: run.prompt_version,
    agent_verdict: run.agent_verdict ?? null,
    total_ms,
    result: run.result,
  });
  if (error && !isMissingSchema(error.message)) console.error("saveRun:", error.message);
}
