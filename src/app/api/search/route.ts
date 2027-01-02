import { z } from "zod";
import { bearer, drainAfter } from "@/lib/queue-server";
import { runSearch } from "@/lib/search-run";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ offset: z.number().int().min(0).optional(), runAt: z.string().optional(), part: z.number().int().min(1).optional() }).passthrough();
/** A run reads at most this many parts (600 companies each). */
const MAX_PARTS = 12;

/**
 * Runs your saved search: reads the job boards, fills the Job inbox and queues fit checks for the
 * best new ads. With many companies found, it runs in parts: each part queues the next.
 */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const body = Body.parse(await req.json().catch(() => ({})));
    const adzuna = process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY ? { id: process.env.ADZUNA_APP_ID, key: process.env.ADZUNA_APP_KEY } : undefined;
    const summary = await runSearch(db, user.id, fetch, { adzuna, offset: body.offset, runAt: body.runAt }).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });
    const part = body.part ?? 1;
    let more = false;
    if (summary.next_offset != null && part < MAX_PARTS) {
      const t = await db.from("tasks").insert({
        user_id: user.id,
        kind: "search",
        label: "Job search",
        detail: `continuing: companies from ${summary.next_offset + 1}`,
        payload: { offset: summary.next_offset, runAt: summary.at, part: part + 1 },
      });
      more = !t.error;
    }
    // The fit checks and next parts it queued run after this answer, one at a time. Inside the
    // queue, the running drain picks them up by itself.
    if ((summary.checks > 0 || more) && !req.headers.get("x-belegfit-queue")) drainAfter(req, db, bearer(req));
    return Response.json({ summary });
  } catch (e) {
    return errorResponse(e);
  }
}
