import { z } from "zod";
import { getLlm } from "@/lib/llm";
import { runCheck } from "@/lib/pipeline";
import { saveRun } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  ad: z.string().min(20, "The job ad looks too short.").max(40_000),
  url: z.string().max(2000).optional(),
  jobId: z.string().uuid().optional(), // re-run an existing job
});

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { ad, url, jobId } = parsed.data;

    const { data: cvRow, error: cvErr } = await db.from("cv").select("text").maybeSingle();
    if (cvErr) throw new HttpError(500, cvErr.message);
    if (!cvRow?.text?.trim()) throw new HttpError(400, "Add your CV first, on the CV tab.");

    const llm = getLlm();
    const result = await runCheck(llm, cvRow.text, ad);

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
    };

    const query = jobId
      ? db.from("jobs").update({ ...row, draft_result: null }).eq("id", jobId).select().single()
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
