import { z } from "zod";
import { loadCheckDocs } from "@/lib/check-docs";
import { cleanAdText } from "@/lib/extract-ad";
import { llmFor } from "@/lib/llm";
import { runCheckAll } from "@/lib/pipeline";
import type { JobFeedback } from "@/lib/schemas";
import { loadMasterLines } from "@/lib/master-db";
import { saveRun } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({
  ad: z.string().min(20, "The job ad looks too short.").max(40_000),
  url: z.string().max(2000).optional(),
  jobId: z.string().uuid().optional(), // re-run an existing job
  cvId: z.string().uuid().optional(), // the CV the report is written for; else the one the decision picks
  foundId: z.string().uuid().optional(), // an ad from the Job inbox: link the new job to it
});

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { url, jobId, cvId, foundId } = parsed.data;
    const ad = cleanAdText(parsed.data.ad);

    // Everything of yours goes into the check: every CV, your LinkedIn (shown, never suggested) and your Career Master.
    // A tailored CV counts only for the job it was made for.
    let fb: JobFeedback | null = null;
    let before: { title: string | null; company: string | null; location: string | null } | null = null;
    if (jobId) {
      const prev = await db.from("jobs").select("feedback, title, company, location").eq("id", jobId).maybeSingle();
      if (!prev.error) {
        const p = prev.data as { feedback?: JobFeedback | null; title: string | null; company: string | null; location: string | null } | null;
        fb = p?.feedback ?? null;
        before = p ? { title: p.title, company: p.company, location: p.location } : null;
      }
    }
    // An ad from the Job inbox: its board already gave the exact title, company and place.
    if (!jobId && foundId) {
      const f = await db.from("found_jobs").select("title, company, location").eq("id", foundId).maybeSingle();
      if (!f.error && f.data) before = f.data as { title: string | null; company: string | null; location: string | null };
    }
    const docs = await loadCheckDocs(db, { cvId, feedback: fb }).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });

    const llm = llmFor(req);
    const { result, cv } = await runCheckAll(llm, ad, { docs, master: await loadMasterLines(db), chosenId: cvId });

    const row = {
      ad,
      url: url || null,
      // A re-run keeps the job's saved title, company and place: the AI may word them differently each
      // time, or not find them (ads often start below the title). They're only filled in when empty.
      title: before?.title || result.extract.title || null,
      company: before?.company || result.extract.company || null,
      location: before?.location || result.extract.location || null,
      check_result: result,
      agent_verdict: result.verdict.verdict,
      rule_verdict: result.rule_verdict,
      model: llm.name,
      prompt_version: result.prompt_version,
      // Only after migration 003, when CVs have ids.
      ...(cv.id !== "cv" ? { cv_id: cv.id, cv_name: cv.name } : {}),
    };

    // On a re-run, notes stay, but a verdict re-checked against the old report no longer applies.
    const feedbackReset = jobId && fb ? { feedback: { ...fb, reassessed: null } } : {};
    const query = jobId
      ? db.from("jobs").update({ ...row, ...feedbackReset, draft_result: null }).eq("id", jobId).select().single()
      : db.from("jobs").insert(row).select().single();
    const { data, error } = await query;
    if (error) throw new HttpError(500, error.message);
    if (foundId && !jobId) await db.from("found_jobs").update({ job_id: data.id, status: "saved" }).eq("id", foundId);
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
