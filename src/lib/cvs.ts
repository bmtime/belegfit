import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchema } from "./runs";

export type CvRecord = { id: string | null; name: string; text: string };

/**
 * Loads one CV: the one asked for, else the default, else the newest.
 * Before migration 003 there is only the single CV in the old `cv` table.
 */
export async function loadCv(db: SupabaseClient, cvId?: string | null): Promise<CvRecord | null> {
  const q = cvId
    ? db.from("cvs").select("id, name, text").eq("id", cvId).maybeSingle()
    : db.from("cvs").select("id, name, text").order("is_default", { ascending: false }).order("updated_at", { ascending: false }).limit(1).maybeSingle();
  const { data, error } = await q;
  if (error && isMissingSchema(error.message)) {
    const old = await db.from("cv").select("text").maybeSingle();
    return old.data?.text ? { id: null, name: "My CV", text: old.data.text } : null;
  }
  if (error) throw new Error(error.message);
  if (!data && cvId) throw new Error("That CV no longer exists. Pick another one.");
  return data?.text?.trim() ? (data as CvRecord) : null;
}

/** All CVs with text, default first. Empty before migration 003. */
export async function loadAllCvs(db: SupabaseClient): Promise<CvRecord[]> {
  const { data, error } = await db
    .from("cvs")
    .select("id, name, text")
    .order("is_default", { ascending: false })
    .order("updated_at", { ascending: false });
  if (error) {
    if (isMissingSchema(error.message)) return [];
    throw new Error(error.message);
  }
  return ((data ?? []) as CvRecord[]).filter((c) => c.text.trim());
}
