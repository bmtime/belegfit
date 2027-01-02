import { discoverStep, type DiscoveryState } from "@/lib/discovery";
import { bearer, drainAfter } from "@/lib/queue-server";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

/** The longest a chain of discovery tasks runs before it waits for you to open the app again. */
const MAX_CHAIN = 150;

/**
 * One step of finding companies with Swiss jobs on public job boards (see lib/discovery.ts).
 * Queues the next step while work is left.
 */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const { data: row, error } = await db.from("saved_searches").select("id, discovery").order("created_at").limit(1).maybeSingle();
    if (error) throw new HttpError(400, error.message);
    if (!row) throw new HttpError(400, "Set up your search first: Job inbox → Search settings.");
    const prior = (row.discovery as DiscoveryState | null) ?? null;
    const result = await discoverStep(db, user.id, fetch, prior).catch((e: Error) => {
      throw new HttpError(502, `Finding companies: ${e.message}`);
    });
    const state = { ...result.state, chained: result.more ? (result.state.chained ?? 0) + 1 : 0 };
    await db.from("saved_searches").update({ discovery: state }).eq("id", row.id);

    let queued = false;
    // Steps are plumbing: keep only the latest finished one, so your task list doesn't fill up.
    await db.from("tasks").delete().eq("kind", "discover").eq("status", "done");
    if (result.more && state.chained < MAX_CHAIN) {
      const t = await db.from("tasks").insert({ user_id: user.id, kind: "discover", label: "Finding companies", detail: progressLine(state), payload: {} });
      queued = !t.error;
      if (queued && !req.headers.get("x-belegfit-queue")) drainAfter(req, db, bearer(req));
    }
    return Response.json({ summary: { listed: result.listed, checked: result.checked, swiss_new: result.swissNew, more: result.more, queued, progress: progressLine(state) } });
  } catch (e) {
    return errorResponse(e);
  }
}

function progressLine(s: DiscoveryState): string {
  const listed = s.steps.filter((x) => x.pages !== null && x.next >= x.pages).length;
  return s.listed_at ? `${s.checked} boards checked, ${s.swiss} with Swiss jobs` : `reading the index: ${listed} of ${s.steps.length} systems done`;
}
