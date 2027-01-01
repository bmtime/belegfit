"use client";
import { supabase } from "@/lib/supabase-client";
import { friendlyDbError, isMissingSchema } from "@/lib/runs";
import type { Job, Run } from "@/lib/types";

/** Calls one of our API routes as the signed-in user. */
export async function callApi(path: string, body: unknown): Promise<{ job: Job }> {
  return callJson(path, body);
}

export async function callJson<T>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...modelHeader() },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `Server error ${res.status}`);
  return json as T;
}

export async function loadJobs(): Promise<Job[]> {
  const { data, error } = await supabase().from("jobs").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Job[];
}

export async function updateJob(id: string, patch: Partial<Job>): Promise<Job> {
  const { data, error } = await supabase().from("jobs").update(patch).eq("id", id).select().single();
  if (error) throw new Error(friendlyDbError(error.message));
  return data as Job;
}

export async function deleteJob(id: string): Promise<void> {
  const { error } = await supabase().from("jobs").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export const totalMs = (steps?: { ms: number }[]) => (steps ?? []).reduce((s, t) => s + t.ms, 0);

/** All runs, newest first. Empty before migration 002. */
export async function loadRuns(): Promise<{ runs: Run[]; migrated: boolean }> {
  const { data, error } = await supabase()
    .from("runs")
    .select("id, job_id, created_at, kind, model, prompt_version, agent_verdict, total_ms, decision:result->coverage->decision->>kind, usage:result->usage, rejected:result->coverage->>rejected, comparison:result->>comparison")
    .order("created_at", { ascending: false })
    .limit(2000);
  if (error) {
    if (isMissingSchema(error.message)) return { runs: [], migrated: false };
    throw new Error(error.message);
  }
  return { runs: (data ?? []) as Run[], migrated: true };
}

/** Today as YYYY-MM-DD in local time. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(y, m - 1, d + days);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

export const fmtDay = (ymd: string) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

/** Reads a PDF, Word or text file into plain text on the server (no AI). */
export async function parseFile(f: File): Promise<{ text: string; format: string; pages?: number; layout?: string }> {
  const { data } = await supabase().auth.getSession();
  const body = new FormData();
  body.append("file", f);
  const res = await fetch("/api/parse-cv", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body });
  const json = await res.json().catch(() => ({ error: `Server error ${res.status}` }));
  if (!res.ok) throw new Error(json.error ?? `Server error ${res.status}`);
  return json;
}

const MODEL_KEY = "belegfit-model";

/** The model picked in the header, remembered in this browser. Empty means the server's default. */
export function chosenModel(): string {
  try {
    return localStorage.getItem(MODEL_KEY) ?? "";
  } catch {
    return "";
  }
}

export function setChosenModel(id: string) {
  try {
    if (id) localStorage.setItem(MODEL_KEY, id);
    else localStorage.removeItem(MODEL_KEY);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

function modelHeader(): Record<string, string> {
  const m = chosenModel();
  return m ? { "x-belegfit-model": m } : {};
}

export type ModelChoice = { id: string; label: string; isDefault: boolean; price?: { input: number; output: number } | null };

export async function loadModels(): Promise<ModelChoice[]> {
  const { data } = await supabase().auth.getSession();
  const res = await fetch("/api/models", { headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` } });
  if (!res.ok) return [];
  return ((await res.json()) as { models: ModelChoice[] }).models;
}

const BUCKET = "cv-files";

/** Keeps the original file of a CV (private to you). Returns false if file storage isn't set up yet (migration 006). */
export async function saveOriginal(cvId: string, f: File): Promise<boolean> {
  const sb = supabase();
  const { data: u } = await sb.auth.getUser();
  if (!u.user) throw new Error("Not signed in.");
  const safe = f.name.normalize("NFKD").replace(/[^\w.-]+/g, "_").slice(-80);
  const path = `${u.user.id}/${cvId}/${safe}`;
  const up = await sb.storage.from(BUCKET).upload(path, f, { upsert: true, contentType: f.type || undefined });
  if (up.error) {
    if (/bucket not found|not found/i.test(up.error.message)) return false;
    throw new Error(up.error.message);
  }
  const { error } = await sb.from("cvs").update({ file_path: path, file_name: f.name, file_type: f.type || null }).eq("id", cvId);
  if (error) {
    if (isMissingSchema(error.message)) return false;
    throw new Error(error.message);
  }
  return true;
}

/** Opens the original file in a new tab through a link that works for one minute. */
export async function openOriginal(path: string) {
  const w = window.open("", "_blank");
  const { data, error } = await supabase().storage.from(BUCKET).createSignedUrl(path, 60);
  if (error || !data?.signedUrl) {
    w?.close();
    throw new Error(error?.message ?? "Couldn't open the file.");
  }
  if (w) w.location.href = data.signedUrl;
  else window.location.href = data.signedUrl;
}
