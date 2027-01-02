import { importAlertEmail } from "@/lib/alert-import";
import { llmFor } from "@/lib/llm";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 120;

const BUDGET_MS = 90_000;

/** Reads the jobs of alert emails the Gmail script sent in, a few at a time. */
export async function POST(req: Request) {
  try {
    const t0 = Date.now();
    const { db, user } = await userClient(req);
    const { data, error } = await db.from("inbound_emails").select("id, subject, html, body_text").eq("status", "new").order("received_at").limit(8);
    if (error) throw new HttpError(400, error.message);
    const llm = llmFor(req);
    const totals = { emails: 0, added: 0, already: 0, inJobs: 0, failed: 0 };
    for (const e of (data ?? []) as { id: string; subject: string | null; html: string | null; body_text: string | null }[]) {
      if (Date.now() - t0 > BUDGET_MS) break;
      try {
        const r = await importAlertEmail(db, user.id, llm, { html: e.html ?? undefined, text: e.body_text ?? undefined });
        // The email's job is done: keep the outcome, drop its body.
        await db.from("inbound_emails").update({ status: "done", result: r, html: null, body_text: null }).eq("id", e.id);
        totals.added += r.added;
        totals.already += r.already;
        totals.inJobs += r.inJobs;
      } catch (err) {
        await db.from("inbound_emails").update({ status: "error", result: { error: (err as Error).message } }).eq("id", e.id);
        totals.failed++;
      }
      totals.emails++;
    }
    const { count } = await db.from("inbound_emails").select("id", { count: "exact", head: true }).eq("status", "new");
    return Response.json({ ...totals, waiting: count ?? 0 });
  } catch (e) {
    return errorResponse(e);
  }
}
