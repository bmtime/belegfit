import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAllCvs } from "./cvs";
import { looseJobKey } from "./duplicates";
import { adForCheck, adUrlKey, detectLanguage, jobKey, titleKey, languageOk, passesFilters, pickForChecks, quickScore, type SearchSettings } from "./job-search";
import { adDetails, isSwiss, readSource, type AdzunaKeys, type Fetcher, type FoundAd, type JobSource } from "./job-sources";
import { linesAsText, usableLines } from "./master";
import { loadMaster } from "./master-db";

export type SavedSearch = SearchSettings & { id: string; name: string; sources: JobSource[]; daily_checks: number; last_run_at: string | null; use_directory?: boolean; last_run?: RunSummary | null };
export type SourceLine = { company: string; kind: string; found: number; kept: number; error?: string };
export type RunSummary = {
  at: string;
  sources: SourceLine[];
  /** The companies found by discovery, counted together. */
  directory?: { boards: number; read: number; found: number; kept: number; errors: number };
  new: number;
  seen: number;
  in_jobs: number;
  /** Ads from alert emails whose full text turned up on the employer's own board. */
  completed?: number;
  checks: number;
  budget_left: number;
  /** While the run isn't finished: where the next part starts. */
  next_offset?: number | null;
};

const MAX_SOURCES = 25;
const MAX_DETAILS_PER_SOURCE = 8;
const MAX_NEW_PER_PART = 80;
/** One part of a run stays well inside a queue task's time. */
const PART_BUDGET_MS = 100_000;
const DIRECTORY_PAGE = 600;
const CONCURRENCY = 8;

type Fresh = FoundAd & { score: number; language: string | null; reasons: { matched: string[]; missing: string[]; partial?: boolean }; job_id: string | null };
type FoundRow = { id: string; source: string; source_id: string; company: string | null; title: string; reasons: { partial?: boolean } | null; status: string };

/** Only Swiss ads are wanted when every place you search is in Switzerland (or remote). */
export function swissOnly(places: string[]): boolean {
  return places.length > 0 && places.every((p) => isSwiss(p) || /^remote$/i.test(p.trim()));
}

/**
 * One part of a search run, as you (row-level security applies). The first part (offset 0) reads
 * the employers you follow; every part reads up to a few hundred of the companies found by
 * discovery. Ads are filtered, ads you've seen are dropped, the rest are scored against your
 * material and saved to the Job inbox. When the last part is done, the best few new ads of the
 * whole run get a full fit check, within the day's budget.
 */
export async function runSearch(
  db: SupabaseClient,
  userId: string,
  fetcher: Fetcher,
  opts: { checks?: boolean; adzuna?: AdzunaKeys; offset?: number; runAt?: string; budgetMs?: number } = {},
): Promise<RunSummary> {
  const t0 = Date.now();
  const left = () => (opts.budgetMs ?? PART_BUDGET_MS) - (Date.now() - t0);
  const offset = opts.offset ?? 0;
  const first = offset === 0;
  const { data: row, error } = await db.from("saved_searches").select("*").order("created_at").limit(1).maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new Error("Set up your search first: Job inbox → Search settings.");
  const s = row as SavedSearch;
  const useDirectory = s.use_directory !== false;
  // Adzuna only with a key: without one it's left out quietly.
  const sources = first ? (s.sources ?? []).filter((x) => x.kind !== "adzuna" || opts.adzuna).slice(0, MAX_SOURCES) : [];

  let directory: JobSource[] = [];
  let directoryTotal = 0;
  if (useDirectory) {
    const d = await db.from("company_boards").select("kind, board, company", { count: "exact" }).eq("status", "swiss").order("kind").order("board").range(offset, offset + DIRECTORY_PAGE - 1);
    if (d.error && !/does not exist|schema cache/i.test(d.error.message)) throw new Error(d.error.message);
    directory = ((d.data ?? []) as { kind: JobSource["kind"]; board: string; company: string | null }[]).map((b) => ({ kind: b.kind, board: b.board, company: b.company || prettify(b.board) }));
    directoryTotal = d.count ?? 0;
  }
  if (first && !sources.length && !directoryTotal) throw new Error("Nothing to search yet: Belegfit is still finding companies, or add employers you follow in Search settings.");

  // What you've already seen, and what's already in your Jobs.
  const [{ data: seenRows }, { data: jobRows }] = await Promise.all([
    db.from("found_jobs").select("id, source, source_id, company, title, reasons, status"),
    db.from("jobs").select("id, url, company, title"),
  ]);
  const found = (seenRows ?? []) as FoundRow[];
  const seen = new Map(found.map((r) => [`${r.source}|${r.source_id}`, r.id]));
  // Ads from alert emails (no full text yet), by company and title: a board ad can complete them.
  const partialByKey = new Map(found.filter((r) => r.reasons?.partial && r.status === "new").map((r) => [looseJobKey(r.company, r.title), r.id]));
  const jobs = (jobRows ?? []) as { id: string; url: string | null; company: string | null; title: string | null }[];
  const jobByUrl = new Map(jobs.filter((j) => j.url).map((j) => [adUrlKey(j.url!), j.id]));
  const jobByKey = new Map(jobs.flatMap((j) => [[jobKey(j.company, j.title), j.id] as const, [looseJobKey(j.company, j.title), j.id] as const]));
  // Company names differ between boards and your saved jobs ("Hamilton Medical AG"): same site and title is the same job too.
  const jobByTitle = new Map(jobs.filter((j) => j.url).map((j) => [titleKey(j.url!, j.title), j.id]));

  const cvs = await loadAllCvs(db);
  const m = await loadMaster(db).catch(() => null);
  const material = [...cvs.map((c) => c.text), m ? linesAsText(usableLines(m.data.master, m.confirmed)) : ""].join("\n");

  const at = new Date().toISOString();
  const runAt = opts.runAt ?? at;
  const summary: RunSummary = { at: runAt, sources: [], new: 0, seen: 0, in_jobs: 0, completed: 0, checks: 0, budget_left: 0 };
  if (useDirectory) summary.directory = { boards: directoryTotal, read: 0, found: 0, kept: 0, errors: 0 };
  const fresh: Fresh[] = [];
  const completions: { id: string; ad: FoundAd; score: number; matched: string[]; missing: string[]; language: string | null }[] = [];
  const stillSeen: string[] = [];
  const keysThisRun = new Set<string>();
  const country = swissOnly(s.places) ? "ch" : undefined;

  // Read boards a few at a time; handle their ads in order.
  type Read = { src: JobSource; ads?: FoundAd[]; error?: string; line?: SourceLine };
  const ordered: { src: JobSource; line?: SourceLine }[] = [
    // Employers' own boards first: they give the full ad, so a job found on both keeps that version.
    ...[...sources].sort((a, b) => Number(a.kind === "adzuna") - Number(b.kind === "adzuna")).map((src) => {
      const line: SourceLine = { company: src.company, kind: src.kind, found: 0, kept: 0 };
      summary.sources.push(line);
      return { src, line };
    }),
    ...directory.map((src) => ({ src })),
  ];
  let next = 0;
  let readCount = 0;
  const results: Read[] = new Array(ordered.length);
  const worker = async () => {
    while (next < ordered.length && left() > 25_000) {
      const i = next++;
      const { src, line } = ordered[i];
      try {
        results[i] = { src, line, ads: await readSource(fetcher, src, s.keywords, { adzuna: opts.adzuna, country }) };
      } catch (e) {
        results[i] = { src, line, error: (e as Error).message };
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  // Boards not reached in time wait for the next part (directory) or are reported (yours).
  const reached = results.filter(Boolean).length;

  const needDetails: { src: JobSource; ad: FoundAd; slot: Fresh | null; completeId?: string }[] = [];
  for (const r of results.slice(0, reached)) {
    if (!r) continue;
    const isDir = !r.line;
    if (isDir) {
      readCount++;
      summary.directory!.read++;
    }
    if (r.error) {
      if (r.line) r.line.error = r.error;
      else summary.directory!.errors++;
      continue;
    }
    const ads = r.ads ?? [];
    if (r.line) r.line.found = ads.length;
    else summary.directory!.found += ads.length;
    let details = 0;
    for (const ad of ads) {
      if (!passesFilters(ad, s).keep) continue;
      const seenId = seen.get(`${ad.source}|${ad.source_id}`);
      if (seenId) {
        stillSeen.push(seenId);
        summary.seen++;
        continue;
      }
      // The same job on two boards, or on a board and in an alert email: keep the first, the one with the full text.
      const key = jobKey(ad.company, ad.title);
      const loose = looseJobKey(ad.company, ad.title);
      if (keysThisRun.has(key) || keysThisRun.has(loose)) continue;
      keysThisRun.add(key);
      keysThisRun.add(loose);
      const partialId = partialByKey.get(loose);
      if (partialId) {
        if (!ad.text && details < MAX_DETAILS_PER_SOURCE) {
          details++;
          needDetails.push({ src: r.src, ad, slot: null, completeId: partialId });
        } else if (ad.text) completions.push({ id: partialId, ad, ...scoreOf(ad.text, material), language: detectLanguage(ad.text) });
        continue;
      }
      if (fresh.length >= MAX_NEW_PER_PART) continue;
      const job_id = jobByUrl.get(adUrlKey(ad.url)) ?? jobByKey.get(key) ?? jobByKey.get(loose) ?? jobByTitle.get(titleKey(ad.url, ad.title)) ?? null;
      const slot: Fresh = { ...ad, score: 0, language: null, reasons: { matched: [], missing: [], ...(ad.partial ? { partial: true } : {}) }, job_id };
      fresh.push(slot);
      if (r.line) r.line.kept++;
      else summary.directory!.kept++;
      if (!ad.text && !ad.partial && details < MAX_DETAILS_PER_SOURCE) {
        details++;
        needDetails.push({ src: r.src, ad, slot });
      }
    }
  }

  // Ad texts the board lists left out (Greenhouse, SmartRecruiters, Workday), a few at once.
  let di = 0;
  const detailWorker = async () => {
    while (di < needDetails.length && left() > 8_000) {
      const d = needDetails[di++];
      try {
        const full = await adDetails(fetcher, d.src, d.ad);
        if (d.slot) Object.assign(d.slot, { text: full.text, url: full.url, title: full.title, location: full.location, posted_at: full.posted_at, remote: full.remote });
        else if (d.completeId && full.text) completions.push({ id: d.completeId, ad: full, ...scoreOf(full.text, material), language: detectLanguage(full.text) });
      } catch {
        /* keep it without text; you can still open it */
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, detailWorker));

  const kept = fresh.filter((a) => {
    a.language = detectLanguage(a.text);
    if (!languageOk(a.language, s)) return false;
    const q = quickScore(a.text, material);
    a.score = q.score;
    a.reasons = { ...a.reasons, matched: q.matched, missing: q.missing };
    return true;
  });

  if (stillSeen.length) {
    for (let i = 0; i < stillSeen.length; i += 200) await db.from("found_jobs").update({ last_seen_at: at }).in("id", stillSeen.slice(i, i + 200));
  }

  // Alert-email ads now complete: their full text and the employer's own link.
  for (const c of completions) {
    const u = await db
      .from("found_jobs")
      .update({ ad: c.ad.text.slice(0, 40_000), url: c.ad.url, location: c.ad.location || null, language: c.language, score: c.score, reasons: { matched: c.matched, missing: c.missing, via: "alert", board: c.ad.source }, last_seen_at: at })
      .eq("id", c.id);
    if (!u.error) summary.completed!++;
  }

  const rows = kept.map((a) => ({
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
  if (rows.length) {
    const ins = await db.from("found_jobs").upsert(rows, { onConflict: "user_id,source,source_id", ignoreDuplicates: true }).select("id, status");
    if (ins.error) throw new Error(ins.error.message);
    summary.new = (ins.data ?? []).filter((r) => r.status === "new").length;
    summary.in_jobs = (ins.data ?? []).filter((r) => r.status === "saved").length;
  }

  // More companies left: the next part carries on.
  const dirEnd = offset + readCount;
  summary.next_offset = useDirectory && (dirEnd < directoryTotal) && readCount > 0 ? dirEnd : null;
  if (useDirectory && readCount === 0 && directory.length > 0) summary.next_offset = offset; // nothing reached in time: try again

  // The day's budget of automatic fit checks, spent once the whole run is in.
  if (summary.next_offset == null) {
    const dayStart = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z").toISOString();
    const { count: usedToday } = await db.from("tasks").select("id", { count: "exact", head: true }).eq("kind", "check").contains("payload", { from: "search" }).gte("created_at", dayStart);
    const budget = Math.max(0, s.daily_checks - (usedToday ?? 0));
    if (opts.checks !== false && budget > 0) {
      const { data: newRows } = await db.from("found_jobs").select("id, title, company, location, url, ad, score, reasons, source").eq("status", "new").gte("first_seen_at", runAt);
      const candidates = ((newRows ?? []) as { id: string; title: string; company: string | null; location: string | null; url: string | null; ad: string | null; score: number | null; reasons: { partial?: boolean } | null }[])
        // Only ads with their full text: an excerpt waits for you to open it with Check fit.
        .filter((r) => !r.reasons?.partial)
        .map((r) => ({ ...r, text: r.ad ?? "", score: r.score ?? 0 }));
      const picks = pickForChecks(candidates, budget);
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
  }

  const total = first ? summary : mergeRuns(s.last_run ?? null, summary);
  await db.from("saved_searches").update({ last_run_at: runAt, last_run: total, updated_at: at }).eq("id", s.id);
  return summary;
}

function scoreOf(text: string, material: string) {
  const q = quickScore(text, material);
  return { score: q.score, matched: q.matched, missing: q.missing };
}

/** Adds a later part of a run to what the earlier parts found. */
export function mergeRuns(prev: RunSummary | null, part: RunSummary): RunSummary {
  if (!prev || prev.at !== part.at) return part;
  const d = prev.directory && part.directory ? { boards: part.directory.boards, read: prev.directory.read + part.directory.read, found: prev.directory.found + part.directory.found, kept: prev.directory.kept + part.directory.kept, errors: prev.directory.errors + part.directory.errors } : (part.directory ?? prev.directory);
  return {
    ...prev,
    directory: d,
    new: prev.new + part.new,
    seen: prev.seen + part.seen,
    in_jobs: prev.in_jobs + part.in_jobs,
    completed: (prev.completed ?? 0) + (part.completed ?? 0),
    checks: prev.checks + part.checks,
    budget_left: part.next_offset == null ? part.budget_left : prev.budget_left,
    next_offset: part.next_offset,
  };
}

export const prettify = (b: string) =>
  b
    .replace(/\.jobs\.personio\.(de|com)$/, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
