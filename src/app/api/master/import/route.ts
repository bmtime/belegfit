import { z } from "zod";
import { llmFor } from "@/lib/llm";
import { parseMaster, confirmList, type MasterData } from "@/lib/master";
import { loadMaster } from "@/lib/master-db";
import { runMasterRules } from "@/lib/pipeline";
import { friendlyDbError } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({
  text: z.string().min(200, "This looks too short for a Career Master.").max(200_000),
  name: z.string().max(80).optional(),
  /** What changed, for the version history. */
  reason: z.string().max(200).optional(),
});

/** Reads the Master (no AI), then proposes wording rules from its notes (AI, grounded in the text). */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const { text, name, reason } = parsed.data;

    const master = parseMaster(text);
    if (!master.items.length && !master.employment.length) {
      throw new HttpError(400, "No projects or jobs found. Headings should be in capitals (e.g. EXPERIENCE) and projects numbered (1., 2., ...).");
    }
    const old = await loadMaster(db).catch(() => null);
    // Rules you edited yourself are kept; otherwise they're proposed again from the new text.
    const keepYours = old?.data.rules_by === "you";
    const { rules, by } = keepYours ? { rules: old!.data.rules, by: "you" as const } : await runMasterRules(llmFor(req), master, text);
    const data: MasterData = { master, rules, rules_by: by, consistency: old?.data.consistency ?? null };
    // Keep your earlier OKs for points that are still there.
    const stillThere = new Set(confirmList(master).map((c) => c.id));
    const confirmed = (old?.confirmed ?? []).filter((id) => stillThere.has(id));

    const { data: row, error } = await db
      .from("career_master")
      .upsert({ user_id: user.id, name: name || old?.name || "Career Master", text, data, confirmed, updated_at: new Date().toISOString(), change_note: reason ?? (old ? "Read again" : "First version") })
      .select()
      .single();
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    return Response.json({ master: row });
  } catch (e) {
    return errorResponse(e);
  }
}
