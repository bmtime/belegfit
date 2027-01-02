import { bearer, drainAfter } from "@/lib/queue-server";
import { runSearch } from "@/lib/search-run";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Runs your saved search now: reads the job boards, fills the Job inbox and queues fit checks for the best new ads. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const adzuna = process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY ? { id: process.env.ADZUNA_APP_ID, key: process.env.ADZUNA_APP_KEY } : undefined;
    const summary = await runSearch(db, user.id, fetch, { adzuna }).catch((e: Error) => {
      throw new HttpError(400, e.message);
    });
    // The fit checks it queued run after this answer, one at a time. Inside the queue, the
    // running drain picks them up by itself.
    if (summary.checks > 0 && !req.headers.get("x-belegfit-queue")) drainAfter(req, db, bearer(req));
    return Response.json({ summary });
  } catch (e) {
    return errorResponse(e);
  }
}
