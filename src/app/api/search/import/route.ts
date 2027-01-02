import { z } from "zod";
import { importAlertEmail } from "@/lib/alert-import";
import { llmFor } from "@/lib/llm";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({ html: z.string().max(2_000_000).optional(), text: z.string().max(400_000).optional() });

/** Adds the jobs in a pasted job alert email to the Job inbox. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success || !(parsed.data.html || parsed.data.text)?.trim()) throw new HttpError(400, "Paste a job alert email first.");
    const r = await importAlertEmail(db, user.id, llmFor(req), parsed.data).catch((e: Error) => {
      throw new HttpError(422, e.message);
    });
    return Response.json(r);
  } catch (e) {
    return errorResponse(e);
  }
}
