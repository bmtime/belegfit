/**
 * Readers for employers' own job boards. Each returns the same shape, so the search doesn't care
 * where an ad came from. Only public job lists that the boards publish for this are read:
 *  - Greenhouse, Lever and Ashby have documented, key-free job board APIs.
 *  - Workday career sites load their jobs from a JSON endpoint on the same site. It isn't
 *    documented, so readers stay gentle: a few requests per employer per run.
 * LinkedIn, jobs.ch and similar boards are not read: their terms forbid automated access.
 */

export type SourceKind = "greenhouse" | "lever" | "ashby" | "workday" | "adzuna";
export type JobSource = {
  kind: SourceKind;
  /** greenhouse/ashby: the board name; lever: the site slug; workday: "host/tenant/site", e.g. "nvidia.wd5.myworkdayjobs.com/nvidia/NVIDIAExternalCareerSite"; adzuna: the country code, e.g. "ch". */
  board: string;
  company: string;
};
export type FoundAd = {
  source: SourceKind;
  source_id: string;
  company: string;
  title: string;
  location: string;
  url: string;
  posted_at: string | null;
  /** The ad as plain text, when the board gives it in the list (else filled later by `details`). */
  text: string;
  remote: boolean;
  /** True when `text` is only an excerpt (Adzuna): the full ad has to be read from its page before a fit check. */
  partial?: boolean;
};
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const UA = "Mozilla/5.0 (compatible; Belegfit/1.0; personal job search)";
const TIMEOUT = 12_000;

async function getJson<T>(f: Fetcher, url: string, init?: RequestInit): Promise<T> {
  const res = await f(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), headers: { "User-Agent": UA, Accept: "application/json", ...(init?.headers ?? {}) } });
  if (res.status === 404) throw new Error("board not found, check its name");
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return (await res.json()) as T;
}

/** HTML (possibly entity-escaped, as Greenhouse sends it) to readable plain text. */
export function htmlToText(html: string): string {
  let s = html;
  if (/&lt;\s*\w/.test(s)) s = decodeEntities(s);
  s = s
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, " ")
    .replace(/<\s*li[^>]*>/gi, "\n- ")
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|h\d|ul|ol|tr|section)\s*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  s = decodeEntities(s);
  return s
    .split("\n")
    .map((l) => l.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter((l, i, a) => l || (i > 0 && a[i - 1]))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", bull: "•", uuml: "ü", ouml: "ö", auml: "ä", Uuml: "Ü", Ouml: "Ö", Auml: "Ä", eacute: "é", egrave: "è", agrave: "à", ccedil: "ç", szlig: "ß" };
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n: string) => named[n] ?? m);
}

const isRemote = (...s: (string | undefined | null)[]) => s.some((x) => !!x && /\bremote\b|home ?office|work from home/i.test(x));

// ---------------------------------------------------------------- Greenhouse
type GhJob = { id: number; title: string; absolute_url: string; updated_at?: string; first_published?: string; location?: { name?: string }; content?: string };
async function readGreenhouse(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const d = await getJson<{ jobs: GhJob[] }>(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s.board)}/jobs?content=true`);
  return (d.jobs ?? []).map((j) => {
    const location = j.location?.name ?? "";
    const text = j.content ? htmlToText(j.content) : "";
    return { source: "greenhouse", source_id: `${s.board}:${j.id}`, company: s.company, title: j.title, location, url: j.absolute_url, posted_at: j.first_published ?? j.updated_at ?? null, text, remote: isRemote(location, j.title) };
  });
}

// ---------------------------------------------------------------- Lever
type LeverJob = { id: string; text: string; hostedUrl: string; createdAt?: number; categories?: { location?: string; allLocations?: string[] }; workplaceType?: string; descriptionPlain?: string; lists?: { text: string; content: string }[]; additionalPlain?: string };
async function readLever(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  let d: LeverJob[];
  try {
    d = await getJson<LeverJob[]>(f, `https://api.lever.co/v0/postings/${encodeURIComponent(s.board)}?mode=json`);
  } catch (e) {
    // Boards hosted in Lever's EU region answer only there.
    if (!/not found/.test((e as Error).message)) throw e;
    d = await getJson<LeverJob[]>(f, `https://api.eu.lever.co/v0/postings/${encodeURIComponent(s.board)}?mode=json`);
  }
  return (d ?? []).map((j) => {
    const location = [j.categories?.location, ...(j.categories?.allLocations ?? [])].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ");
    const lists = (j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`).join("\n\n");
    const text = [j.descriptionPlain, lists, j.additionalPlain].filter(Boolean).join("\n\n").trim();
    return { source: "lever", source_id: `${s.board}:${j.id}`, company: s.company, title: j.text, location, url: j.hostedUrl, posted_at: j.createdAt ? new Date(j.createdAt).toISOString() : null, text, remote: j.workplaceType === "remote" || isRemote(location) };
  });
}

// ---------------------------------------------------------------- Ashby
type AshbyJob = { id: string; title: string; location?: string; secondaryLocations?: { location?: string }[]; jobUrl: string; publishedAt?: string; descriptionPlain?: string; descriptionHtml?: string; isListed?: boolean; isRemote?: boolean; workplaceType?: string };
async function readAshby(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const d = await getJson<{ jobs: AshbyJob[] }>(f, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(s.board)}`);
  return (d.jobs ?? [])
    .filter((j) => j.isListed !== false)
    .map((j) => {
      const location = [j.location, ...(j.secondaryLocations ?? []).map((x) => x.location)].filter(Boolean).join(" · ");
      const text = j.descriptionPlain?.trim() || (j.descriptionHtml ? htmlToText(j.descriptionHtml) : "");
      return { source: "ashby", source_id: `${s.board}:${j.id}`, company: s.company, title: j.title, location, url: j.jobUrl, posted_at: j.publishedAt ?? null, text, remote: !!j.isRemote || j.workplaceType === "Remote" || isRemote(location) };
    });
}

// ---------------------------------------------------------------- Workday
type WdList = { total?: number; jobPostings?: { title: string; externalPath: string; locationsText?: string; postedOn?: string; bulletFields?: string[] }[] };
type WdDetail = { jobPostingInfo?: { id?: string; jobReqId?: string; title?: string; jobDescription?: string; location?: string; additionalLocations?: string[]; externalUrl?: string; startDate?: string; remoteType?: string } };

/** "host/tenant/site" → the JSON base and the public page base. */
export function workdayBase(board: string): { api: string; page: string; host: string } {
  const [host, tenant, site] = board.split("/");
  if (!host || !tenant || !site || !/(myworkdayjobs|myworkdaysite)\.com$/.test(host)) throw new Error("Workday board must look like host/tenant/site");
  const page = host.endsWith("myworkdaysite.com") ? `https://${host}/recruiting/${tenant}/${site}` : `https://${host}/${site}`;
  return { api: `https://${host}/wday/cxs/${tenant}/${site}`, page, host };
}

/** Workday has no "list everything with text": search by each keyword (up to 6), 20 results each. */
async function readWorkday(f: Fetcher, s: JobSource, keywords: string[]): Promise<FoundAd[]> {
  const { api, page } = workdayBase(s.board);
  const terms = keywords.length ? keywords.slice(0, 6) : [""];
  const seen = new Map<string, FoundAd>();
  for (const searchText of terms) {
    const d = await getJson<WdList>(f, `${api}/jobs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ appliedFacets: {}, limit: 20, offset: 0, searchText }),
    });
    for (const j of d.jobPostings ?? []) {
      if (seen.has(j.externalPath)) continue;
      seen.set(j.externalPath, {
        source: "workday",
        source_id: `${s.board}:${j.externalPath}`,
        company: s.company,
        title: j.title,
        location: j.locationsText ?? "",
        url: `${page}${j.externalPath}`,
        posted_at: null,
        text: "",
        remote: isRemote(j.locationsText, ...(j.bulletFields ?? [])),
      });
    }
  }
  return [...seen.values()];
}

/** Workday lists carry no ad text: fetch it for the few ads that pass the filters. */
export async function workdayDetails(f: Fetcher, board: string, ad: FoundAd): Promise<FoundAd> {
  const { api } = workdayBase(board);
  const path = ad.source_id.slice(board.length + 1);
  const d = await getJson<WdDetail>(f, `${api}${path}`);
  const p = d.jobPostingInfo ?? {};
  const location = [p.location, ...(p.additionalLocations ?? [])].filter(Boolean).join(" · ") || ad.location;
  return {
    ...ad,
    title: p.title || ad.title,
    location,
    url: p.externalUrl || ad.url,
    posted_at: p.startDate ? new Date(p.startDate).toISOString() : ad.posted_at,
    text: p.jobDescription ? htmlToText(p.jobDescription) : "",
    remote: ad.remote || /remote/i.test(p.remoteType ?? "") || isRemote(location),
  };
}

// ---------------------------------------------------------------- Adzuna (all companies)
type AdzunaJob = { id: string | number; title: string; description?: string; redirect_url: string; created?: string; company?: { display_name?: string }; location?: { display_name?: string; area?: string[] } };
export type AdzunaKeys = { id: string; key: string };

/**
 * Adzuna collects ads from many sites. Its API is searched by role, one request per title, for
 * ads of the last 30 days. It returns an excerpt of each ad, so these ads are marked partial.
 * Its terms ask for "Jobs by Adzuna" next to every ad shown, and for its own links.
 */
async function readAdzuna(f: Fetcher, s: JobSource, keywords: string[], keys?: AdzunaKeys): Promise<FoundAd[]> {
  if (!keys?.id || !keys?.key) throw new Error("needs an Adzuna key (ADZUNA_APP_ID and ADZUNA_APP_KEY in Vercel)");
  const country = /^[a-z]{2}$/.test(s.board) ? s.board : "ch";
  const seen = new Map<string, FoundAd>();
  for (const what of keywords.slice(0, 10)) {
    const q = new URLSearchParams({ app_id: keys.id, app_key: keys.key, what_phrase: what, results_per_page: "50", max_days_old: "30", sort_by: "date", "content-type": "application/json" });
    const d = await getJson<{ results?: AdzunaJob[] }>(f, `https://api.adzuna.com/v1/api/jobs/${country}/search/1?${q}`);
    for (const j of d.results ?? []) {
      const id = String(j.id);
      if (seen.has(id)) continue;
      const location = j.location?.display_name ?? (j.location?.area ?? []).slice(-1)[0] ?? "";
      const title = htmlToText(j.title);
      const text = j.description ? htmlToText(j.description) : "";
      seen.set(id, { source: "adzuna", source_id: `${country}:${id}`, company: j.company?.display_name ?? "", title, location, url: j.redirect_url, posted_at: j.created ?? null, text, remote: isRemote(location, title, text), partial: true });
    }
  }
  return [...seen.values()];
}

export async function readSource(f: Fetcher, s: JobSource, keywords: string[], opts: { adzuna?: AdzunaKeys } = {}): Promise<FoundAd[]> {
  if (s.kind === "adzuna") return readAdzuna(f, s, keywords, opts.adzuna);
  if (s.kind === "greenhouse") return readGreenhouse(f, s);
  if (s.kind === "lever") return readLever(f, s);
  if (s.kind === "ashby") return readAshby(f, s);
  if (s.kind === "workday") return readWorkday(f, s, keywords);
  throw new Error(`unknown source ${(s as JobSource).kind}`);
}

/**
 * Works out the job board from a careers or job link you paste, e.g.
 * https://jobs.ashbyhq.com/deepjudge/… → ashby "deepjudge".
 */
export function detectSource(raw: string, company = ""): JobSource | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  const name = (b: string) => company || b.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const board = host.startsWith("boards-api") ? parts[2] : parts[0] === "embed" ? u.searchParams.get("for") : parts[0];
    return board ? { kind: "greenhouse", board, company: name(board) } : null;
  }
  if (/(^|\.)lever\.co$/.test(host)) {
    const board = host.startsWith("api") ? parts[2] : parts[0];
    return board ? { kind: "lever", board, company: name(board) } : null;
  }
  if (host === "jobs.ashbyhq.com" || host === "api.ashbyhq.com") {
    const board = host === "api.ashbyhq.com" ? parts[2] : parts[0];
    return board ? { kind: "ashby", board, company: name(board) } : null;
  }
  if (host.endsWith("myworkdayjobs.com")) {
    // https://nvidia.wd5.myworkdayjobs.com/[en-US/]NVIDIAExternalCareerSite/job/…
    const tenant = host.split(".")[0];
    const rest = parts[0] && /^[a-z]{2}-[A-Z]{2}$/.test(parts[0]) ? parts.slice(1) : parts;
    const site = rest[0] === "wday" ? rest[3] : rest[0];
    return site ? { kind: "workday", board: `${host}/${tenant}/${site}`, company: name(tenant) } : null;
  }
  if (host.endsWith("myworkdaysite.com")) {
    // https://wd3.myworkdaysite.com/[en-US/]recruiting/hamilton/hamilton_careers_medical/job/…
    const rest = parts[0] && /^[a-z]{2}-[A-Z]{2}$/.test(parts[0]) ? parts.slice(1) : parts;
    const i = rest.indexOf("recruiting");
    const tenant = i >= 0 ? rest[i + 1] : undefined;
    const site = i >= 0 ? rest[i + 2] : undefined;
    return tenant && site ? { kind: "workday", board: `${host}/${tenant}/${site}`, company: name(tenant) } : null;
  }
  return null;
}
