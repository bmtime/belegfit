"use client";
import { supabase } from "@/lib/supabase-client";
import type { Job } from "@/lib/types";

/** Calls one of our API routes as the signed-in user. */
export async function callApi(path: string, body: unknown): Promise<{ job: Job }> {
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `Server error ${res.status}`);
  return json;
}

export async function loadJobs(): Promise<Job[]> {
  const { data, error } = await supabase().from("jobs").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Job[];
}

export async function updateJob(id: string, patch: Partial<Job>): Promise<Job> {
  const { data, error } = await supabase().from("jobs").update(patch).eq("id", id).select().single();
  if (error) throw new Error(error.message);
  return data as Job;
}

export async function deleteJob(id: string): Promise<void> {
  const { error } = await supabase().from("jobs").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const totalMs = (steps?: { ms: number }[]) => (steps ?? []).reduce((s, t) => s + t.ms, 0);
