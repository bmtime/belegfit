/**
 * Finding companies by themselves, the way open-source job tools do it (job-radar's `seed`):
 * Common Crawl's public URL index lists the pages it crawled on each job board system, so the
 * board names in those links are the companies that publish jobs there. Each board is then read
 * once, lightly, to count its jobs in Switzerland; the daily search reads the boards that have some.
 *
 * It runs as a chain of short queue tasks (kind "discover"): each task reads a few index pages or
 * checks a few hundred boards, saves where it got to in saved_searches.discovery, and queues the
 * next task while work is left. If a chain stops (a deploy, your sign-in expired), opening the app
 * starts it again where it left off.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOARD_KINDS, probeBoard, type BoardKind, type Fetcher } from "./job-sources";

export type IndexStep = { kind: BoardKind; url: string; matchType: "prefix" | "domain"; pages: number | null; next: number; found: number; error?: string };
export type DiscoveryState = {
  crawl: string;
  started_at: string;
  steps: IndexStep[];
  listed_at?: string;
  done_at?: string;
  checked: number;
  swiss: number;
  chained: number;
  last_error?: string;
};

/** Where each system's boards live, as Common Crawl index queries. */
export const INDEX_QUERIES: { kind: BoardKind; url: string; matchType: "prefix" | "domain" }[] = [
  { kind: "greenhouse", url: "boards.greenhouse.io/", matchType: "prefix" },
  { kind: "greenhouse", url: "job-boards.greenhouse.io/", matchType: "prefix" },
  { kind: "greenhouse", url: "job-boards.eu.greenhouse.io/", matchType: "prefix" },
  { kind: "lever", url: "jobs.lever.co/", matchType: "prefix" },
  { kind: "lever", url: "jobs.eu.lever.co/", matchType: "prefix" },
  { kind: "ashby", url: "jobs.ashbyhq.com/", matchType: "prefix" },
  { kind: "smartrecruiters", url: "jobs.smartrecruiters.com/", matchType: "prefix" },
  { kind: "smartrecruiters", url: "careers.smartrecruiters.com/", matchType: "prefix" },
  { kind: "workable", url: "apply.workable.com/", matchType: "prefix" },
  { kind: "personio", url: "jobs.personio.de", matchType: "domain" },
  { kind: "personio", url: "jobs.personio.com", matchType: "domain" },
  { kind: "recruitee", url: "recruitee.com", matchType: "domain" },
];

const RESERVED = new Set(["", "api", "embed", "j", "jobs", "job", "static", "assets", "favicon.ico", "robots.txt", "sitemap.xml", "sitemap", "oneclick-ui", "login", "signup", "search", "www", "app", "careers", "help", "support", "blog", "privacy", "terms", "v1", "v0", "posting-api", "cdn-cgi", "_next", "widget"]);
const SLUG = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;

/** The board name in a link found in the index, or null for pages that aren't a company's board. */
export function boardFromUrl(kind: BoardKind, raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.startsWith("http") ? raw : `https://${raw}`);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
  if (kind === "personio") return /^[a-z0-9-]+\.jobs\.personio\.(de|com)$/.test(host) && !RESERVED.has(host.split(".")[0]) ? host : null;
  if (kind === "recruitee") {
    const m = host.match(/^([a-z0-9-]+)\.recruitee\.com$/);
    return m && !RESERVED.has(m[1]) ? m[1] : null;
  }
  let slug = parts[0] ?? "";
  // boards.greenhouse.io/embed/job_board?for=acme
  if (kind === "greenhouse" && slug === "embed") slug = u.searchParams.get("for") ?? "";
  if (RESERVED.has(slug.toLowerCase()) || !SLUG.test(slug)) return null;
  // Lever and SmartRecruiters names are case-sensitive; the others are not.
  return kind === "lever" || kind === "smartrecruiters" ? slug : slug.toLowerCase();
}

/** Board names in one page of index results (one JSON object per line). */
export function boardsFromIndexPage(kind: BoardKind, body: string): string[] {
  const out = new Set<string>();
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    let url = "";
    try {
      url = (JSON.parse(line) as { url?: string }).url ?? "";
    } catch {
      url = line.split(" ")[0] ?? "";
    }
    const b = url && boardFromUrl(kind, url);
    if (b) out.add(b);
  }
  return [...out];
}

const INDEX = "https://index.commoncrawl.org";
const UA = "Mozilla/5.0 (compatible; Belegfit/1.0; personal job search)";

async function indexFetch(f: Fetcher, url: string, timeout: number): Promise<Response> {
  // The index is shared and often busy: one request at a time, a few gentle retries.
  let last: Response | Error = new Error("not tried");
  for (let i = 0; i < 3; i++) {
    try {
      const res = await f(url, { signal: AbortSignal.timeout(timeout), headers: { "User-Agent": UA } });
      if (res.ok || res.status === 404) return res;
      last = res;
      if (res.status !== 503 && res.status !== 429 && res.status < 500) return res;
    } catch (e) {
      last = e as Error;
    }
    await new Promise((r) => setTimeout(r, 4000 * (i + 1)));
  }
  if (last instanceof Error) throw last;
  return last;
}

export async function newestCrawl(f: Fetcher): Promise<string> {
  const res = await indexFetch(f, `${INDEX}/collinfo.json`, 20_000);
  if (!res.ok) throw new Error(`Common Crawl index answered ${res.status}`);
  const list = (await res.json()) as { id: string }[];
  const id = list.map((c) => c.id).filter((x) => /^CC-MAIN-\d{4}-\d{2}$/.test(x)).sort().pop();
  if (!id) throw new Error("Common Crawl lists no crawl");
  return id;
}

function indexUrl(crawl: string, step: Pick<IndexStep, "url" | "matchType">, extra: Record<string, string>): string {
  const q = new URLSearchParams({ url: step.url, matchType: step.matchType, output: "json", fl: "url", filter: "status:200", ...extra });
  return `${INDEX}/${crawl}-index?${q}`;
}

export function freshState(crawl: string, now = new Date()): DiscoveryState {
  return { crawl, started_at: now.toISOString(), steps: INDEX_QUERIES.map((q) => ({ ...q, pages: null, next: 0, found: 0 })), checked: 0, swiss: 0, chained: 0 };
}

/** A month after a finished round, boards are looked for again (a new crawl) and "none" boards rechecked. */
export const ROUND_EVERY_MS = 30 * 24 * 3600_000;
export const needsWork = (s: DiscoveryState | null | undefined, now = Date.now()) => !s || !s.done_at || now - new Date(s.done_at).getTime() > ROUND_EVERY_MS;

export type StepResult = { state: DiscoveryState; more: boolean; listed: number; checked: number; swissNew: number };

const CHECK_BATCH = 240;
const CONCURRENCY = 12;

/**
 * One task's worth of discovery, within `budgetMs`. Lists boards from the index first, then checks
 * boards not checked yet. Returns the new state and whether work is left.
 */
export async function discoverStep(db: SupabaseClient, userId: string, f: Fetcher, prior: DiscoveryState | null, budgetMs = 100_000, now = () => Date.now()): Promise<StepResult> {
  const t0 = now();
  const left = () => budgetMs - (now() - t0);
  let state = prior;
  if (!state || (state.done_at && Date.now() - new Date(state.done_at).getTime() > ROUND_EVERY_MS)) {
    const crawl = await newestCrawl(f);
    state = freshState(crawl);
    // A new round: boards without Swiss jobs last time, or that failed, get checked again.
    await db.from("company_boards").update({ status: "new" }).in("status", ["none", "error"]);
  }
  state = { ...state, steps: state.steps.map((s) => ({ ...s })) };
  let listed = 0;

  // 1. List boards from the index, one page at a time.
  for (const step of state.steps) {
    while (left() > 35_000 && (step.pages === null || step.next < step.pages)) {
      try {
        if (step.pages === null) {
          const res = await indexFetch(f, indexUrl(state.crawl, step, { showNumPages: "true" }), 30_000);
          if (res.status === 404) {
            step.pages = 0;
            break;
          }
          if (!res.ok) throw new Error(`answered ${res.status}`);
          const n = (await res.json()) as { pages?: number } | number;
          step.pages = typeof n === "number" ? n : (n.pages ?? 0);
          continue;
        }
        const res = await indexFetch(f, indexUrl(state.crawl, step, { page: String(step.next) }), 60_000);
        const body = res.status === 404 ? "" : res.ok ? await res.text() : null;
        if (body === null) throw new Error(`answered ${res.status}`);
        const boards = boardsFromIndexPage(step.kind, body);
        for (let i = 0; i < boards.length; i += 500) {
          const rows = boards.slice(i, i + 500).map((board) => ({ user_id: userId, kind: step.kind, board }));
          const up = await db.from("company_boards").upsert(rows, { onConflict: "user_id,kind,board", ignoreDuplicates: true });
          if (up.error) throw new Error(up.error.message);
        }
        step.found += boards.length;
        listed += boards.length;
        step.next++;
        delete step.error;
      } catch (e) {
        // Leave this page for the next task; the index is often just busy.
        step.error = (e as Error).message;
        state.last_error = `${step.url}: ${step.error}`;
        break;
      }
    }
    if (left() <= 35_000) break;
  }
  const listingDone = state.steps.every((s) => s.pages !== null && s.next >= s.pages);
  if (listingDone && !state.listed_at) state.listed_at = new Date().toISOString();

  // 2. Check boards for Swiss jobs, a batch at a time, a dozen at once.
  let checked = 0;
  let swissNew = 0;
  while (left() > 15_000) {
    const { data, error } = await db.from("company_boards").select("id, kind, board").eq("status", "new").order("discovered_at").limit(CHECK_BATCH);
    if (error) throw new Error(error.message);
    const batch = (data ?? []) as { id: string; kind: BoardKind; board: string }[];
    if (!batch.length) break;
    let i = 0;
    const updates: { id: string; patch: Record<string, unknown> }[] = [];
    const worker = async () => {
      while (i < batch.length && left() > 10_000) {
        const b = batch[i++];
        const at = new Date().toISOString();
        try {
          const p = await probeBoard(f, b.kind, b.board);
          updates.push({ id: b.id, patch: { status: p.swiss > 0 ? "swiss" : "none", swiss_jobs: p.swiss, total_jobs: p.total, checked_at: at, error: null, ...(p.company ? { company: p.company.slice(0, 120) } : {}) } });
          if (p.swiss > 0) swissNew++;
        } catch (e) {
          const msg = (e as Error).message;
          updates.push({ id: b.id, patch: { status: /not found/.test(msg) ? "gone" : "error", error: msg.slice(0, 200), checked_at: at } });
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    // Save in parallel, a few at a time (each row has its own counts).
    for (let j = 0; j < updates.length; j += 20) {
      await Promise.all(updates.slice(j, j + 20).map((u) => db.from("company_boards").update(u.patch).eq("id", u.id)));
    }
    checked += updates.length;
    if (updates.length < batch.length) break;
  }
  state.checked += checked;
  state.swiss += swissNew;

  const { count: stillNew } = await db.from("company_boards").select("id", { count: "exact", head: true }).eq("status", "new");
  const more = !listingDone || (stillNew ?? 0) > 0;
  if (!more) state.done_at = new Date().toISOString();
  return { state, more, listed, checked, swissNew };
}

export const ALL_KINDS = BOARD_KINDS;
