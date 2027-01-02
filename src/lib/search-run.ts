import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAllCvs } from "./cvs";
import { looseJobKey } from "./duplicates";
import { adForCheck, adUrlKey, detectLanguage, jobKey, titleKey, languageOk, passesFilters, pickForChecks, quickScore, type SearchSettings } from "./job-search";
import { readSource, workdayDetails, type AdzunaKeys, type Fetcher, type FoundAd, type JobSource } from "./job-sources";
import { linesAsText, usableLines } from "./master";
import { loadMaster } from "./master-db";

export type SavedSearch = SearchSettings & { id: string; name: string; sources: JobSource[]; daily_checks: number; last_run_at: string | null };
export type RunSummary = {
  at: string;
  sources: { company: string; kind: string; found: number; kept: number; error?: string }[];
  new: number;
  seen: number;
  in_jobs: number;
  checks: number;
  budget_left: number;
};

const MAX_SOURCES = 25;
const MAX_DETAILS_PER_SOURCE = 8;
const MAX_NEW_PER_RUN = 60;

/**
 * One search run, as you (row-level security applies): read every board, filter, drop ads you've
 * seen, score the rest against your material, save them to the Job inbox, and queue a full fit
 * check for the best few within the day's budget.
 */
export async function runSearch(db: SupabaseClient, userId: string, fetcher: Fetcher, opts: { checks?: boolean; adzuna?: AdzunaKeys } = {}): Promise<RunSummary> {
  const { data: row, error } = await db.from("saved_searches").select("*").order("created_at").limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Set up your search first: Job inbox → Search settings.");
  const s = row as SavedSearch;
  const sources = (s.sources ?? []).slice(0, MAX_SOURCES);
  if (!sources.length) throw new Error("Choose where to search: all companies (Adzuna) or employers you follow, in Search settings.");

  // What you've already seen, and what's already in your Jobs.
  const [{ data: seenRows }, { data: jobRows }] = await Promise.all([
    db.from("found_jobs").select("id, source, source_id"),
    db.from("jobs").select("id, url, company, title"),
  ]);
  const seen = new Map(((seenRows ?? []) as { id: string; source: string; source_id: string }[]).map((r) => [`${r.source}|${r.source_id}`, r.id]));
  const jobs = (jobRows ?? []) as { id: string; url: string | null; company: string | null; title: string | null }[];
  const jobByUrl = new Map(jobs.filter((j) => j.url).map((j) => [adUrlKey(j.url!), j.id]));
  const jobByKey = new Map(jobs.flatMap((j) => [[jobKey(j.company, j.title), j.id] as const, [looseJobKey(j.company, j.title), j.id] as const]));
  // Company names differ between boards and your saved jobs ("Hamilton Medical AG"): same site and title is the same job too.
  const jobByTitle = new Map(jobs.filter((j) => j.url).map((j) => [titleKey(j.url!, j.title), j.id]));

  const cvs = await loadAllCvs(db);
  const m = await loadMaster(db).catch(() => null);
  const material = [...cvs.map((c) => c.text), m ? linesAsText(usableLines(m.data.master, m.confirmed)) : ""].join("\n");

  const summary: RunSummary = { at: new Date().toISOString(), sources: [], new: 0, seen: 0, in_jobs: 0, checks: 0, budget_left: 0 };
  const fresh: (FoundAd & { score: number; language: string | null; reasons: { matched: string[]; missing: string[]; partial?: boolean }; job_id: string | null })[] = [];
  const stillSeen: string[] = [];
  const keysThisRun = new Set<string>();

  // Employers' own boards first: they give the full ad, so a job found on both keeps that version.
  for (const src of [...sources].sort((a, b) => Number(a.kind === "adzuna") - Number(b.kind === "adzuna"))) {
    const line: RunSummary["sources"][number] = { company: src.company, kind: src.kind, found: 0, kept: 0 };
    summary.sources.push(line);
    let ads: FoundAd[];
    try {
      ads = await readSource(fetcher, src, s.keywords, { adzuna: opts.adzuna });
    } catch (e) {
      line.error = (e as Error).message;
      continue;
    }
    line.found = ads.length;
    let details = 0;
    for (let ad of ads) {
      if (!passesFilters(ad, s).keep) continue;
      const seenId = seen.get(`${ad.source}|${ad.source_id}`);
      if (seenId) {
        stillSeen.push(seenId);
        summary.seen++;
        continue;
      }
      // The same job can come from its employer's board and from Adzuna: keep the first (the board, with the full text).
      const key = jobKey(ad.company, ad.title);
      const loose = looseJobKey(ad.company, ad.title);
      if (keysThisRun.has(key) || keysThisRun.has(loose)) continue;
      keysThisRun.add(key);
      keysThisRun.add(loose);
      if (ad.source === "workday" && !ad.text) {
        if (details >= MAX_DETAILS_PER_SOURCE) continue;
        details++;
        try {
          ad = await workdayDetails(fetcher, src.board, ad);
        } catch {
          /* keep it without text; you can still open it */
        }
      }
      const language = detectLanguage(ad.text);
      if (!languageOk(language, s)) continue;
      const job_id = jobByUrl.get(adUrlKey(ad.url)) ?? jobByKey.get(key) ?? jobByKey.get(loose) ?? jobByTitle.get(titleKey(ad.url, ad.title)) ?? null;
      const q = quickScore(ad.text, material);
      fresh.push({ ...ad, score: q.score, language, reasons: { matched: q.matched, missing: q.missing, ...(ad.partial ? { partial: true } : {}) }, job_id });
      line.kept++;
      if (fresh.length >= MAX_NEW_PER_RUN) break;
    }
  }

  if (stillSeen.length) await db.from("found_jobs").update({ last_seen_at: summary.at }).in("id", stillSeen);

  const rows = fresh.map((a) => ({
    user_id: userId,
    search_id: s.id,
    source: a.source,
    source_id: a.source_id,
    company: a.company,
    title: a.title,
    location: a.location || null,
    url: a.url,
    posted_at: a.posted_at,
    ad: a.text.slice(0, 40_000) || null,
    language: a.language,
    score: a.score,
    reasons: a.reasons,
    status: a.job_id ? "saved" : "new",
    job_id: a.job_id,
  }));
  let inserted: { id: string; title: string; company: string | null; location: string | null; url: string | null; ad: string | null; score: number | null; status: string; source: string }[] = [];
  if (rows.length) {
    const ins = await db.from("found_jobs").upsert(rows, { onConflict: "user_id,source,source_id", ignoreDuplicates: true }).select("id, title, company, location, url, ad, score, status, source");
    if (ins.error) throw new Error(ins.error.message);
    inserted = ins.data ?? [];
  }
  summary.new = inserted.filter((r) => r.status === "new").length;
  summary.in_jobs = inserted.filter((r) => r.status === "saved").length;

  // The day's budget of automatic fit checks.
  const dayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").toISOString();
  const { count: usedToday } = await db.from("tasks").select("id", { count: "exact", head: true }).eq("kind", "check").contains("payload", { from: "search" }).gte("created_at", dayStart);
  const budget = Math.max(0, s.daily_checks - (usedToday ?? 0));
  if (opts.checks !== false && budget > 0) {
    const picks = pickForChecks(
      // Only ads with their full text: an excerpt (Adzuna) waits for you to open it with Check fit.
      inserted.filter((r) => r.status === "new" && r.source !== "adzuna").map((r) => ({ ...r, text: r.ad ?? "", score: r.score ?? 0 })),
      budget,
    );
    if (picks.length) {
      const tasks = picks.map((p) => ({
        user_id: userId,
        kind: "check",
        label: "Fit check",
        detail: `${p.title}${p.company ? ` · ${p.company}` : ""} (found by search)`.slice(0, 200),
        payload: { ad: adForCheck(p), url: p.url ?? undefined, foundId: p.id, from: "search" },
      }));
      const t = await db.from("tasks").insert(tasks);
      if (!t.error) {
        await db.from("found_jobs").update({ status: "checking" }).in("id", picks.map((p) => p.id));
        summary.checks = picks.length;
      }
    }
  }
  summary.budget_left = Math.max(0, budget - summary.checks);

  await db.from("saved_searches").update({ last_run_at: summary.at, last_run: summary, updated_at: summary.at }).eq("id", s.id);
  return summary;
}
