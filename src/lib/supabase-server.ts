import { createClient, type SupabaseClient, type User } from "@supabase/supabase-js";
import { supabaseUrl } from "./supabase-url";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Builds a Supabase client that acts as the signed-in user, so row-level
 * security applies, and checks the user is the one allowed email.
 */
export async function userClient(req: Request): Promise<{ db: SupabaseClient; user: User }> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_KEY;
  if (!url || !key) throw new HttpError(500, "Supabase is not configured on the server.");

  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) throw new HttpError(401, "Not signed in.");

  const db = createClient(supabaseUrl(url), key.trim(), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "Your session has expired. Sign in again.");

  const allowed = process.env.ALLOWED_EMAIL?.trim().toLowerCase();
  if (!allowed || data.user.email?.toLowerCase() !== allowed) {
    throw new HttpError(403, "This account is not allowed to use the app.");
  }
  return { db, user: data.user };
}

export function errorResponse(e: unknown): Response {
  const status = e instanceof HttpError ? e.status : 500;
  const message = e instanceof Error ? e.message : "Something went wrong.";
  return Response.json({ error: message }, { status });
}
