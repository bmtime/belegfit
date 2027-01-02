import { z } from "zod";
import type { JobFeedback } from "@/lib/schemas";
import { insertPoint, parseMaster, type MasterData } from "@/lib/master";
import { loadMaster } from "@/lib/master-db";
import { friendlyDbError } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

const Body = z.object({
  itemId: z.string().min(1).max(200),
  text: z.string().trim().min(8, "Write the point as you'd want it in your Master.").max(600),
  /** Keep it out of use until you tick it, like any point marked CONFIRM. */
  confirm: z.boolean().default(false),
  jobId: z.string().uuid().optional(),
  reqKey: z.string().max(400).optional(),
});

/**
 * Adds one point, worded by you, under a project or job in your Career Master. No AI: the text is
 * yours. The Master is read again in code; your wording rules and ticks are kept. The database keeps
 * the version before this one, so it can be restored.
 */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { itemId, text, confirm, jobId, reqKey } = parsed.data;

    const m = await loadMaster(db);
    if (!m) throw new HttpError(400, "Upload your Career Master first (My CV → Career Master).");
    const item = m.data.master.items.find((i) => i.id === itemId);
    if (!item) throw new HttpError(400, "That project isn't in your Career Master any more. Pick another one.");
    const point = confirm && !/\bCONFIRM\b/.test(text) ? `${text} (CONFIRM)` : text;
    const newText = insertPoint(m.text, itemId, point);
    if (!newText) throw new HttpError(400, "Couldn't find that project in your Master's text. Add the point in Edit text instead.");

    let jobTitle = "";
    let fb: JobFeedback | null = null;
    if (jobId) {
      const { data: job } = await db.from("jobs").select("title, company, feedback").eq("id", jobId).maybeSingle();
      jobTitle = [job?.title, job?.company].filter(Boolean).join(" at ");
      fb = (job?.feedback as JobFeedback | null) ?? null;
    }

    const data: MasterData = { ...m.data, master: parseMaster(newText) };
    const where = [item.org, item.title].filter(Boolean).join(" – ");
    const { error } = await db
      .from("career_master")
      .update({ text: newText, data, updated_at: new Date().toISOString(), change_note: `Added a point to ${where}${jobTitle ? `, from your note on ${jobTitle}` : ""}` })
      .eq("user_id", m.user_id);
    if (error) throw new HttpError(500, friendlyDbError(error.message));

    const { data: v } = await db.from("career_master_versions").select("version").order("version", { ascending: false }).limit(1).maybeSingle();
    const version = (v?.version as number | undefined) ?? undefined;

    // Remember on the note that it's in the Master now.
    if (jobId && reqKey && fb?.rows?.[reqKey]) {
      fb.rows[reqKey] = { ...fb.rows[reqKey], in_master: { text: point, item: where, at: new Date().toISOString(), version } };
      await db.from("jobs").update({ feedback: fb }).eq("id", jobId);
    }
    return Response.json({ ok: true, version, item: where });
  } catch (e) {
    return errorResponse(e);
  }
}
