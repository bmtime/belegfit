import { hashKey, newInboundKey } from "@/lib/inbound";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** A new key for the Gmail script. It's shown once; the old one stops working. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const key = newInboundKey();
    const { error } = await db.from("inbound_keys").upsert({ user_id: user.id, key_hash: hashKey(key), created_at: new Date().toISOString(), last_used_at: null }, { onConflict: "user_id" });
    if (error) throw new HttpError(400, error.message);
    return Response.json({ key });
  } catch (e) {
    return errorResponse(e);
  }
}
