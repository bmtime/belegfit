import { z } from "zod";
import { TASK_KINDS } from "@/lib/queue";
import { bearer, drainAfter } from "@/lib/queue-server";
import { friendlyDbError } from "@/lib/runs";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Task = z.object({
  kind: z.enum(TASK_KINDS),
  label: z.string().min(1).max(80),
  detail: z.string().max(200).optional(),
  payload: z.record(z.string(), z.unknown()),
  jobId: z.string().uuid().optional(),
});
const Body = z.object({ tasks: z.array(Task).min(1).max(50) });

/** Adds tasks to your queue and answers at once; the server works through them after the response. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? "Bad request.");
    const model = req.headers.get("x-belegfit-model")?.trim() || null;
    const rows = parsed.data.tasks.map((t) => ({
      user_id: user.id,
      kind: t.kind,
      label: t.label,
      detail: t.detail ?? null,
      payload: t.payload,
      job_id: t.jobId ?? null,
      // A model comparison names its own model; everything else uses the one picked in the app.
      model: t.kind === "compare-models" ? null : model,
    }));
    const { data, error } = await db.from("tasks").insert(rows).select();
    if (error) throw new HttpError(500, friendlyDbError(error.message));
    drainAfter(req, db, bearer(req));
    return Response.json({ tasks: data }, { status: 202 });
  } catch (e) {
    return errorResponse(e);
  }
}
