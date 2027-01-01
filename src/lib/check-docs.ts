import type { SupabaseClient } from "@supabase/supabase-js";
import { docKind } from "./coverage";
import { loadAllCvs, loadCv } from "./cvs";
import type { CheckDoc } from "./pipeline";
import type { JobFeedback } from "./schemas";

/**
 * Everything of yours that goes into a fit check: every CV, your LinkedIn (shown, never suggested)
 * and, for a job, the CVs tailored for it. Tailored CVs of other jobs are left out.
 */
export async function loadCheckDocs(db: SupabaseClient, opts: { cvId?: string; feedback?: JobFeedback | null }): Promise<CheckDoc[]> {
  const tailoredHere = opts.feedback?.tailored_cv_ids ?? [];
  const all = await loadAllCvs(db);
  let docs: CheckDoc[] = all
    .filter((c) => c.id)
    .map((c) => {
      const kind = docKind(c.name);
      return { id: c.id!, name: c.name, text: c.text, kind, sendable: kind === "cv" || (kind === "tailored" && tailoredHere.includes(c.id!)) };
    })
    .filter((d) => d.kind !== "tailored" || d.sendable || d.id === opts.cvId);
  if (!docs.length) {
    // Before migration 003 there's one CV without an id.
    const one = await loadCv(db, opts.cvId);
    if (!one) throw new Error("Add your CV first, on the My CV tab.");
    docs = [{ id: one.id ?? "cv", name: one.name, text: one.text, kind: "cv", sendable: true }];
  }
  if (opts.cvId && !docs.some((d) => d.id === opts.cvId)) throw new Error("That CV no longer exists. Pick another one.");
  return docs;
}
