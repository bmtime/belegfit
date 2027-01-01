import { z } from "zod";
import { loadAllCvs } from "@/lib/cvs";
import { llmFor } from "@/lib/llm";
import { matchMaster, runCheck } from "@/lib/pipeline";
import { loadMasterLines } from "@/lib/master-db";
import { friendlyDbError, MIGRATION_HINT } from "@/lib/runs";
import type { CheckResult, CvComparison } from "@/lib/schemas";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ jobId: z.string().uuid() });
const MAX_CVS = 4;

/**
 * Checks one job against each of your CVs, using the requirements already
 * read from the ad, so every CV is judged on the same list. Two model calls per CV.
 */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { jobId } = parsed.data;

    const { data: job, error: jobErr } = await db.from("jobs").select("check_result").eq("id", jobId).single();
    if (jobErr || !job?.check_result) throw new HttpError(404, "Job not found, or not checked yet.");
    const cvs = (await loadAllCvs(db)).slice(0, MAX_CVS);
    if (cvs.length === 0) throw new HttpError(400, `Add your CVs on the My CV tab first. ${MIGRATION_HINT}`);
    if (cvs.length < 2) throw new HttpError(400, "Add a second CV on the My CV tab to compare.");

    const check = job.check_result as CheckResult;
    const llm = llmFor(req);
    const out: CvComparison = { at: new Date().toISOString(), model: llm.name, results: [] };
    const started = Date.now();
    const coveredByAny = new Set<string>();
    for (const cv of cvs) {
      if (Date.now() - started > 230_000) {
        out.error = "Stopped early to stay within the time limit. Compare again for the rest.";
        break;
      }
      try {
        const r = await runCheck(llm, cv.text, "", { extract: check.extract });
        const status = new Map(r.matches.map((m) => [m.req_id, m.status]));
        r.matches.filter((m) => m.status === "matched").forEach((m) => coveredByAny.add(m.req_id));
        out.results.push({
          cv_id: cv.id!,
          cv_name: cv.name,
          verdict: r.verdict.verdict,
          rule_verdict: r.rule_verdict,
          summary: r.verdict.summary,
          counts: r.counts,
          must_missing: r.extract.requirements.filter((q) => q.type === "must" && status.get(q.id) === "missing").map((q) => q.text),
        });
      } catch (e) {
        // Usually a rate limit on the free Gemini tier: keep what we have.
        out.error = `${cv.name}: ${(e as Error).message}`;
        break;
      }
    }

    // What your Career Master covers that none of your CVs does: the case for a tailored CV.
    const master = await loadMasterLines(db);
    const uncovered = check.extract.requirements.filter((q) => !coveredByAny.has(q.id));
    if (master?.length && uncovered.length && out.results.length) {
      try {
        const mm = await matchMaster(llm, uncovered, master);
        out.master_covers = uncovered
          .filter((q) => mm.hints[q.id]?.status === "matched")
          .map((q) => ({ req_id: q.id, requirement: q.text, type: q.type, quote: mm.hints[q.id].quote, item: mm.hints[q.id].item }));
      } catch {
        /* keep the comparison even if this extra step fails */
      }
    }

    const { data, error } = await db.from("jobs").update({ cv_compare: out }).eq("id", jobId).select().single();
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    return Response.json({ job: data });
  } catch (e) {
    return errorResponse(e);
  }
}
