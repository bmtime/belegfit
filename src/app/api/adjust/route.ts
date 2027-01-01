import { z } from "zod";
import { loadAllCvs } from "@/lib/cvs";
import { llmFor } from "@/lib/llm";
import { linesAsText, usableLines } from "@/lib/master";
import { loadMaster } from "@/lib/master-db";
import { runAdjust } from "@/lib/pipeline";
import type { CheckResult } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({ jobId: z.string().uuid() });

/**
 * Preview only: proposes how to add the fit check's suggested lines to the CV it named.
 * Saves nothing. The page applies the edits you keep and saves them when you click.
 */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");

    const { data: job, error } = await db.from("jobs").select("check_result").eq("id", parsed.data.jobId).single();
    if (error || !job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    const check = job.check_result as CheckResult;
    const d = check.coverage?.decision;
    if (d?.kind !== "adjust" || !d.cv_id) throw new HttpError(400, "The fit check didn't suggest adjusting a CV for this job. Re-run the check first.");

    const cvs = await loadAllCvs(db);
    const cv = cvs.find((c) => c.id === d.cv_id);
    if (!cv) throw new HttpError(400, `${d.cv_name || "That CV"} no longer exists. Re-run the check.`);
    const m = await loadMaster(db).catch(() => null);
    // Terms in the new lines are checked against all your material, so a tool named in another CV still counts.
    const material = [...cvs.map((c) => c.text), ...(m ? [linesAsText(usableLines(m.data.master, m.confirmed))] : [])];

    const llm = llmFor(req);
    const { edits, step } = await runAdjust(llm, check, cv, material, m?.data.rules);
    return Response.json({ cv: { id: cv.id, name: cv.name, text: cv.text }, edits, step });
  } catch (e) {
    return errorResponse(e);
  }
}
