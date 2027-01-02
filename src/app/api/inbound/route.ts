import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { hashKey } from "@/lib/inbound";
import { supabaseUrl } from "@/lib/supabase-url";

export const runtime = "nodejs";
export const maxDuration = 20;

const Body = z.object({
  key: z.string().min(20).max(200),
  id: z.string().min(1).max(200),
  from: z.string().max(300).optional(),
  subject: z.string().max(500).optional(),
  date: z.string().max(40).optional(),
  html: z.string().max(1_500_000).optional(),
  text: z.string().max(300_000).optional(),
});

/**
 * Where the Gmail script sends job alert emails. No sign-in: the script's secret key says whose
 * they are. The email is only stored here; Belegfit reads its jobs when you open the app.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bad request." }, { status: 400 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_KEY;
  if (!url || !anon) return Response.json({ error: "Not configured." }, { status: 500 });
  const d = parsed.data;
  if (!d.html && !d.text) return Response.json({ error: "Empty email." }, { status: 400 });
  const sent = d.date && !Number.isNaN(Date.parse(d.date)) ? new Date(d.date).toISOString() : null;
  const db = createClient(supabaseUrl(url), anon.trim(), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await db.rpc("submit_alert_email", {
    p_key_hash: hashKey(d.key),
    p_message_id: d.id,
    p_sender: d.from ?? null,
    p_subject: d.subject ?? null,
    p_sent_at: sent,
    p_html: d.html ?? null,
    p_text: d.text ?? null,
  });
  if (error) return Response.json({ error: "Couldn't store the email." }, { status: 500 });
  if (data === "unknown key") return Response.json({ error: "Unknown key: create a new one in Belegfit and put it in the script." }, { status: 401 });
  if (data === "too many today") return Response.json({ error: "Too many emails today." }, { status: 429 });
  return Response.json({ ok: true });
}
