import { z } from "zod";
import { loadCv } from "@/lib/cvs";
import { llmFor } from "@/lib/llm";
import { runDraft } from "@/lib/pipeline";
import { lintDraft } from "@/lib/lint";
import { loadMaster, loadMasterLines } from "@/lib/master-db";
import type { CheckResult } from "@/lib/schemas";
import { saveRun } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({
  jobId: z.string().uuid(),
  language: z.enum(["English", "German", "French", "Italian"]),
});

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId, language } = parsed.data;

    const { data: job, error: jobErr } = await db.from("jobs").select("*").eq("id", jobId).single();
    if (jobErr || !job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    // Use the same CV the job was checked against, so line numbers line up.
    const cvRow = await loadCv(db, (job as { cv_id?: string | null }).cv_id ?? null).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });
    if (!cvRow) throw new HttpError(400, "Add your CV first.");

    const llm = llmFor(req);
    const drafted = await runDraft(llm, cvRow.text, job.check_result as CheckResult, language, await loadMasterLines(db));
    const master = await loadMaster(db).catch(() => null);
    const result = master ? { ...drafted, lint: lintDraft(drafted, master.data.rules) } : drafted;
    const { data, error } = await db.from("jobs").update({ draft_result: result }).eq("id", jobId).select().single();
    if (error) throw new HttpError(500, error.message);
    await saveRun(db, { job_id: jobId, kind: "draft", model: llm.name, prompt_version: result.prompt_version, trace: result.trace, result });
    return Response.json({ job: data });
  } catch (e) {
    return errorResponse(e);
  }
}
