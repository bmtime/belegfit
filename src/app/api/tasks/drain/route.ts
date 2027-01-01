import { bearer, drainAfter } from "@/lib/queue-server";
import { errorResponse, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Carries on with your queue: after a hand-over, a retry, or when the app sees work waiting. */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    drainAfter(req, db, bearer(req));
    return Response.json({ ok: true }, { status: 202 });
  } catch (e) {
    return errorResponse(e);
  }
}
