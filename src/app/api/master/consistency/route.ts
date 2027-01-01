import { loadAllCvs } from "@/lib/cvs";
import { llmFor } from "@/lib/llm";
import { compareRoles, compareSchools, type ConsistencyReport } from "@/lib/master";
import { loadMaster } from "@/lib/master-db";
import { runDocRoles } from "@/lib/pipeline";
import { friendlyDbError } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Compares the jobs, dates and schools in every CV with the Career Master. One AI call per CV. */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const m = await loadMaster(db);
    if (!m) throw new HttpError(400, "Add your Career Master first.");
    const cvs = await loadAllCvs(db);
    if (!cvs.length) throw new HttpError(400, "Add at least one CV first.");

    const llm = llmFor(req);
    const report: ConsistencyReport = { at: new Date().toISOString(), model: llm.name, docs: [], issues: [] };
    // Three at a time, to stay inside free-tier rate limits.
    for (let i = 0; i < cvs.length; i += 3) {
      const batch = cvs.slice(i, i + 3);
      const res = await Promise.all(batch.map((cv) => runDocRoles(llm, cv.text).then((r) => ({ cv, r })).catch((e: Error) => ({ cv, err: e.message }))));
      for (const x of res) {
        if ("err" in x) {
          report.docs.push({ name: x.cv.name, roles: 0, issues: 0 });
          report.issues.push({ doc: x.cv.name, kind: "missing", text: `Couldn't read this CV: ${x.err}`, doc_value: "", master_value: "" });
          continue;
        }
        const issues = [...compareRoles(x.cv.name, x.r.roles, m.data.master), ...compareSchools(x.cv.name, x.r.schools, m.data.master)];
        report.docs.push({ name: x.cv.name, roles: x.r.roles.length, issues: issues.length });
        report.issues.push(...issues);
      }
    }
    const { error } = await db.from("career_master").update({ data: { ...m.data, consistency: report } }).eq("user_id", m.user_id);
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    return Response.json({ report });
  } catch (e) {
    return errorResponse(e);
  }
}
