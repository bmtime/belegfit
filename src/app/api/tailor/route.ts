import { z } from "zod";
import { loadAllCvs } from "@/lib/cvs";
import { quickFit } from "@/lib/cv-fit";
import { llmFor } from "@/lib/llm";
import { usableLines } from "@/lib/master";
import { loadMaster } from "@/lib/master-db";
import { runTailor } from "@/lib/pipeline";
import { friendlyDbError } from "@/lib/runs";
import type { CheckResult } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ jobId: z.string().uuid(), baseCvId: z.string().uuid().optional() });

/** Builds a CV for one job from your Master and all your CVs, checks it, and saves it as a new CV for you to review. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId, baseCvId } = parsed.data;

    const { data: job, error } = await db.from("jobs").select("title, company, cv_id, check_result").eq("id", jobId).single();
    if (error || !job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    const check = job.check_result as CheckResult;
    const cvs = await loadAllCvs(db);
    if (!cvs.length) throw new HttpError(400, "Add a CV first: the tailored CV follows its layout.");
    const m = await loadMaster(db).catch(() => null);
    if (!m) throw new HttpError(400, "Add your Career Master first: a tailored CV is built from it.");

    // Layout from the CV you chose, else the one the job was checked with, else the closest by keywords.
    const base =
      cvs.find((c) => c.id === baseCvId) ??
      cvs.find((c) => c.id === job.cv_id) ??
      [...cvs].sort((a, b) => quickFit(check.extract.requirements, b.text).score - quickFit(check.extract.requirements, a.text).score)[0];
    const others = cvs.filter((c) => c.id !== base.id);

    const llm = llmFor(req);
    const result = await runTailor(llm, check, base, others, usableLines(m.data.master, m.confirmed), m.data.rules);

    const name = `${(result.name || `${job.title ?? "Job"} (tailored)`).slice(0, 50)}`;
    const { data: cv, error: insErr } = await db.from("cvs").insert({ user_id: user.id, name, text: result.text, is_default: false }).select("id, name").single();
    if (insErr) throw new HttpError(500, friendlyDbError(insErr.message));
    return Response.json({ cv, result });
  } catch (e) {
    return errorResponse(e);
  }
}
