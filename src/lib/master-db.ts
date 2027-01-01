import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingSchema } from "./runs";
import { usableLines, type MasterData, type MasterLine } from "./master";

export type MasterRow = { user_id: string; name: string; text: string; data: MasterData; confirmed: string[]; updated_at: string };

/** The Career Master, or null if there is none yet (or migration 005 hasn't run). */
export async function loadMaster(db: SupabaseClient): Promise<MasterRow | null> {
  const { data, error } = await db.from("career_master").select("*").maybeSingle();
  if (error) {
    if (isMissingSchema(error.message)) return null;
    throw new Error(error.message);
  }
  return data?.data?.master ? (data as MasterRow) : null;
}

export async function loadMasterLines(db: SupabaseClient): Promise<MasterLine[] | undefined> {
  const m = await loadMaster(db).catch(() => null);
  return m ? usableLines(m.data.master, m.confirmed) : undefined;
}
