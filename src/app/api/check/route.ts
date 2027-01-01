import { z } from "zod";
import { docKind } from "@/lib/coverage";
import { loadAllCvs, loadCv } from "@/lib/cvs";
import { cleanAdText } from "@/lib/extract-ad";
import { llmFor } from "@/lib/llm";
import { runCheckAll, type CheckDoc } from "@/lib/pipeline";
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
});

export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { url, jobId, cvId } = parsed.data;
    const ad = cleanAdText(parsed.data.ad);

    // Everything of yours goes into the check: every CV, your LinkedIn (shown, never suggested) and your Career Master.
    // A tailored CV counts only for the job it was made for.
    let tailoredHere: string[] = [];
    let fb: JobFeedback | null = null;
    let before: { title: string | null; company: string | null; location: string | null } | null = null;
    if (jobId) {
      const prev = await db.from("jobs").select("feedback, title, company, location").eq("id", jobId).maybeSingle();
      if (!prev.error) {
        const p = prev.data as { feedback?: JobFeedback | null; title: string | null; company: string | null; location: string | null } | null;
        fb = p?.feedback ?? null;
        before = p ? { title: p.title, company: p.company, location: p.location } : null;
      }
      tailoredHere = fb?.tailored_cv_ids ?? [];
    }
    const all = await loadAllCvs(db);
    let docs: CheckDoc[] = all
      .filter((c) => c.id)
      .map((c) => {
        const kind = docKind(c.name);
        return { id: c.id!, name: c.name, text: c.text, kind, sendable: kind === "cv" || (kind === "tailored" && tailoredHere.includes(c.id!)) };
      })
      .filter((d) => d.kind !== "tailored" || d.sendable || d.id === cvId);
    if (!docs.length) {
      // Before migration 003 there's one CV without an id.
      const one = await loadCv(db, cvId).catch((e: Error) => {
        throw new HttpError(400, e.message);
      });
      if (!one) throw new HttpError(400, "Add your CV first, on the My CV tab.");
      docs = [{ id: one.id ?? "cv", name: one.name, text: one.text, kind: "cv", sendable: true }];
    }
    if (cvId && !docs.some((d) => d.id === cvId)) throw new HttpError(400, "That CV no longer exists. Pick another one.");

    const llm = llmFor(req);
    const { result, cv } = await runCheckAll(llm, ad, { docs, master: await loadMasterLines(db), chosenId: cvId });

    const row = {
      ad,
      url: url || null,
      // A re-run keeps what it can't find again (ads often start below the title), instead of wiping it.
      title: result.extract.title || before?.title || null,
      company: result.extract.company || before?.company || null,
      location: result.extract.location || before?.location || null,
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
