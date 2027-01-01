import { z } from "zod";
import { llmFor } from "@/lib/llm";
import { loadMasterLines } from "@/lib/master-db";
import { runReassess } from "@/lib/pipeline";
import { friendlyDbError, saveRun } from "@/lib/runs";
import type { CheckResult, JobFeedback } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ jobId: z.string().uuid() });

/** A second verdict that takes your notes on requirements into account. */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId } = parsed.data;

    const { data: job, error } = await db.from("jobs").select("*").eq("id", jobId).single();
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    if (!job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    const feedback = (job.feedback ?? { rows: {} }) as JobFeedback;

    const llm = llmFor(req);
    let result;
    try {
      result = await runReassess(llm, job.check_result as CheckResult, feedback, await loadMasterLines(db));
    } catch (e) {
      throw new HttpError(400, (e as Error).message);
    }
    const { ms, ...reassessed } = result;
    const { data, error: upErr } = await db
      .from("jobs")
      .update({ feedback: { ...feedback, reassessed } })
      .eq("id", jobId)
      .select()
      .single();
    if (upErr) throw new HttpError(500, friendlyDbError(upErr.message));
    await saveRun(db, {
      job_id: jobId,
      kind: "check",
      model: llm.name,
      prompt_version: `${result.prompt_version}+notes`,
      agent_verdict: reassessed.verdict.verdict,
      trace: [{ step: "re-assess with notes", ms, model: llm.name, retried: false }],
      result: reassessed,
    });
    return Response.json({ job: data });
  } catch (e) {
    return errorResponse(e);
  }
}
