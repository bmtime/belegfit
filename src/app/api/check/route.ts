import { z } from "zod";
import { loadCv } from "@/lib/cvs";
import { cleanAdText } from "@/lib/extract-ad";
import { llmFor } from "@/lib/llm";
import { runCheck } from "@/lib/pipeline";
import { loadMasterLines } from "@/lib/master-db";
import { saveRun } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({
  ad: z.string().min(20, "The job ad looks too short.").max(40_000),
  url: z.string().max(2000).optional(),
  jobId: z.string().uuid().optional(), // re-run an existing job
  cvId: z.string().uuid().optional(), // which CV to check against; default CV if left out
});

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { url, jobId, cvId } = parsed.data;
    const ad = cleanAdText(parsed.data.ad);

    const cv = await loadCv(db, cvId).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });
    if (!cv) throw new HttpError(400, "Add your CV first, on the My CV tab.");

    const llm = llmFor(req);
    const result = await runCheck(llm, cv.text, ad, { master: await loadMasterLines(db) });

    const row = {
      ad,
      url: url || null,
      title: result.extract.title || null,
      company: result.extract.company || null,
      location: result.extract.location || null,
      check_result: result,
      agent_verdict: result.verdict.verdict,
      rule_verdict: result.rule_verdict,
      model: llm.name,
      prompt_version: result.prompt_version,
      // Only after migration 003, when CVs have ids.
      ...(cv.id ? { cv_id: cv.id, cv_name: cv.name } : {}),
    };

    // On a re-run, notes stay, but a verdict re-checked against the old report no longer applies.
    let feedbackReset = {};
    if (jobId) {
      const prev = await db.from("jobs").select("feedback").eq("id", jobId).maybeSingle();
      const fb = (prev.data as { feedback?: { rows?: unknown } | null } | null)?.feedback;
      if (!prev.error && fb) feedbackReset = { feedback: { ...fb, reassessed: null } };
    }
    const query = jobId
      ? db.from("jobs").update({ ...row, ...feedbackReset, draft_result: null }).eq("id", jobId).select().single()
      : db.from("jobs").insert(row).select().single();
    const { data, error } = await query;
    if (error) throw new HttpError(500, error.message);
    await saveRun(db, {
      job_id: data.id,
      kind: "check",
      model: llm.name,
      prompt_version: result.prompt_version,
      agent_verdict: result.verdict.verdict,
      trace: result.trace,
      result,
    });
    return Response.json({ job: data });
  } catch (e) {
    return errorResponse(e);
  }
}
