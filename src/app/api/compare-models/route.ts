import { z } from "zod";
import { loadCheckDocs } from "@/lib/check-docs";
import { llmForModel } from "@/lib/llm";
import { loadMasterLines } from "@/lib/master-db";
import { runCheckAll } from "@/lib/pipeline";
import { saveRun } from "@/lib/runs";
import type { JobFeedback } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ jobId: z.string().uuid(), model: z.string().min(1).max(120) });

/**
 * Evals: checks a saved job again with one model, with the same material as a normal check.
 * The result is kept in the run history (so Evals can compare models) but the job's own
 * report isn't changed.
 */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId, model } = parsed.data;
    const llm = llmForModel(model);
    if (!llm) throw new HttpError(400, "That model isn't available on this server.");

    const { data: job, error } = await db.from("jobs").select("id, ad, feedback").eq("id", jobId).single();
    if (error || !job) throw new HttpError(404, "Job not found.");
    const docs = await loadCheckDocs(db, { feedback: job.feedback as JobFeedback | null }).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });
    const { result } = await runCheckAll(llm, job.ad, { docs, master: await loadMasterLines(db) });
    const tagged = { ...result, comparison: true };
    await saveRun(db, {
      job_id: job.id,
      kind: "check",
      model: llm.name,
      prompt_version: result.prompt_version,
      agent_verdict: result.verdict.verdict,
      trace: result.trace,
      result: tagged,
    });
    return Response.json({
      model: llm.name,
      verdict: result.verdict.verdict,
      decision: result.coverage?.decision.kind ?? null,
      ms: result.trace.reduce((s, t) => s + t.ms, 0),
      usage: result.usage ?? null,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
