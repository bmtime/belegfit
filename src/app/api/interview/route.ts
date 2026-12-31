import { z } from "zod";
import { getLlm } from "@/lib/llm";
import { runInterview } from "@/lib/pipeline";
import { friendlyDbError, saveRun } from "@/lib/runs";
import type { CheckResult } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ jobId: z.string().uuid() });

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId } = parsed.data;

    const [{ data: cvRow }, { data: job, error: jobErr }] = await Promise.all([
      db.from("cv").select("text").maybeSingle(),
      db.from("jobs").select("check_result").eq("id", jobId).single(),
    ]);
    if (jobErr || !job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    if (!cvRow?.text) throw new HttpError(400, "Add your CV first.");

    const llm = getLlm();
    const result = await runInterview(llm, cvRow.text, job.check_result as CheckResult);
    const { data, error } = await db.from("jobs").update({ interview_result: result }).eq("id", jobId).select().single();
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    await saveRun(db, { job_id: jobId, kind: "interview", model: llm.name, prompt_version: result.prompt_version, trace: result.trace, result });
    return Response.json({ job: data });
  } catch (e) {
    return errorResponse(e);
  }
}
