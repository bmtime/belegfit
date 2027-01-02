/**
 * Readers for employers' own job boards. Each returns the same shape, so the search doesn't care
 * where an ad came from. Only public job lists that the boards publish for this are read:
 *  - Greenhouse, Lever and Ashby have documented, key-free job board APIs.
 *  - Workday career sites load their jobs from a JSON endpoint on the same site. It isn't
 *    documented, so readers stay gentle: a few requests per employer per run.
 *  - SmartRecruiters, Workable, Personio and Recruitee publish documented, key-free job feeds too.
 * LinkedIn, Indeed, jobs.ch and similar boards are not read: their terms forbid automated access.
 * Their job alert emails can be pasted in instead (alert-import.ts).
 */

export type SourceKind = "greenhouse" | "lever" | "ashby" | "workday" | "smartrecruiters" | "workable" | "personio" | "recruitee" | "adzuna";
/** Job board systems whose boards Belegfit can find by itself (see discovery.ts). */
export const BOARD_KINDS = ["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "personio", "recruitee"] as const;
export type BoardKind = (typeof BOARD_KINDS)[number];
export type JobSource = {
  kind: SourceKind;
  /** greenhouse/ashby/workable/recruitee: the board name; smartrecruiters: the company identifier; personio: the host, e.g. "acme.jobs.personio.de"; lever: the site slug; workday: "host/tenant/site", e.g. "nvidia.wd5.myworkdayjobs.com/nvidia/NVIDIAExternalCareerSite"; adzuna: the country code, e.g. "ch". */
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
/** The list without text (light); `adDetails` reads the text of the few ads that pass the filters. */
async function readGreenhouse(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const d = await getJson<{ jobs: GhJob[] }>(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(s.board)}/jobs`);
  return (d.jobs ?? []).map((j) => {
    const location = j.location?.name ?? "";
    return { source: "greenhouse", source_id: `${s.board}:${j.id}`, company: s.company, title: j.title, location, url: j.absolute_url, posted_at: j.first_published ?? j.updated_at ?? null, text: "", remote: isRemote(location, j.title) };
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

// ---------------------------------------------------------------- SmartRecruiters
type SrPosting = { id: string; name: string; releasedDate?: string; company?: { name?: string }; location?: { city?: string; region?: string; country?: string; remote?: boolean; fullLocation?: string } };
type SrDetail = SrPosting & { applyUrl?: string; postingUrl?: string; jobAd?: { sections?: Record<string, { title?: string; text?: string }> } };
const srLocation = (l: SrPosting["location"]) => l?.fullLocation || [l?.city, l?.region, countryName(l?.country)].filter(Boolean).join(", ");

/** Public Posting API. Lists only (up to 500 ads); `adDetails` reads the text. */
async function readSmartRecruiters(f: Fetcher, s: JobSource, country?: string): Promise<FoundAd[]> {
  const out: FoundAd[] = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const q = new URLSearchParams({ limit: "100", offset: String(offset), ...(country ? { country } : {}) });
    const d = await getJson<{ totalFound?: number; content?: SrPosting[] }>(f, `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(s.board)}/postings?${q}`);
    for (const j of d.content ?? []) {
      const location = srLocation(j.location);
      out.push({ source: "smartrecruiters", source_id: `${s.board}:${j.id}`, company: s.company || j.company?.name || s.board, title: j.name, location, url: `https://jobs.smartrecruiters.com/${encodeURIComponent(s.board)}/${j.id}`, posted_at: j.releasedDate ?? null, text: "", remote: !!j.location?.remote || isRemote(location) });
    }
    if (!d.content?.length || offset + 100 >= (d.totalFound ?? 0)) break;
  }
  return out;
}

// ---------------------------------------------------------------- Workable
type WkJob = { title: string; shortcode: string; country?: string; city?: string; state?: string; telecommuting?: boolean; workplace_type?: string; url?: string; application_url?: string; shortlink?: string; published_on?: string; created_at?: string; description?: string };
async function workableList(f: Fetcher, board: string, details: boolean) {
  return getJson<{ name?: string; jobs?: WkJob[] }>(f, `https://www.workable.com/api/accounts/${encodeURIComponent(board)}${details ? "?details=true" : ""}`);
}
async function readWorkable(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const d = await workableList(f, s.board, true);
  return (d.jobs ?? []).map((j) => {
    const location = [j.city, j.state, j.country].filter(Boolean).join(", ");
    return { source: "workable", source_id: `${s.board}:${j.shortcode}`, company: s.company || d.name || s.board, title: j.title, location, url: j.url || j.shortlink || `https://apply.workable.com/${s.board}/j/${j.shortcode}/`, posted_at: j.published_on ?? j.created_at ?? null, text: j.description ? htmlToText(j.description) : "", remote: !!j.telecommuting || /remote/i.test(j.workplace_type ?? "") || isRemote(location) };
  });
}

// ---------------------------------------------------------------- Personio
type PersonioPos = { id: string; name: string; offices: string[]; createdAt: string | null; text: string };
/** Personio's public XML feed of open positions, parsed without a library. */
export function parsePersonioXml(xml: string): PersonioPos[] {
  const tag = (b: string, t: string) => {
    const m = b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`));
    return m ? cdata(m[1]).trim() : "";
  };
  const cdata = (x: string) => x.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  return [...xml.matchAll(/<position>([\s\S]*?)<\/position>/g)].map((m) => {
    const b = m[1];
    const extra = [...(b.match(/<additionalOffices>([\s\S]*?)<\/additionalOffices>/)?.[1] ?? "").matchAll(/<office>([\s\S]*?)<\/office>/g)].map((x) => cdata(x[1]).trim());
    const main = b.replace(/<additionalOffices>[\s\S]*?<\/additionalOffices>/, "");
    const descs = [...b.matchAll(/<jobDescription>([\s\S]*?)<\/jobDescription>/g)].map((x) => `${tag(x[1], "name")}\n${htmlToText(tag(x[1], "value"))}`);
    return { id: tag(b, "id"), name: decodeEntities(tag(b, "name")), offices: [tag(main, "office"), ...extra].filter(Boolean).map(decodeEntities), createdAt: tag(b, "createdAt") || null, text: descs.join("\n\n").trim() };
  });
}
async function personioFeed(f: Fetcher, host: string): Promise<PersonioPos[]> {
  if (!/^[a-z0-9-]+\.jobs\.personio\.(de|com)$/.test(host)) throw new Error("Personio board must look like name.jobs.personio.de");
  const res = await f(`https://${host}/xml?language=en`, { signal: AbortSignal.timeout(TIMEOUT), headers: { "User-Agent": UA, Accept: "application/xml" } });
  if (res.status === 404) throw new Error("board not found, check its name");
  if (!res.ok) throw new Error(`answered ${res.status}`);
  return parsePersonioXml(await res.text());
}
async function readPersonio(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const pos = await personioFeed(f, s.board);
  return pos.map((p) => {
    const location = p.offices.join(" · ");
    return { source: "personio", source_id: `${s.board}:${p.id}`, company: s.company, title: p.name, location, url: `https://${s.board}/job/${p.id}`, posted_at: p.createdAt, text: p.text, remote: isRemote(location, p.name) };
  });
}

// ---------------------------------------------------------------- Recruitee
type RcOffer = { id: number; title: string; slug?: string; city?: string; country?: string; country_code?: string; location?: string; remote?: boolean; description?: string; requirements?: string; careers_url?: string; published_at?: string; company_name?: string };
async function recruiteeOffers(f: Fetcher, board: string) {
  if (!/^[a-z0-9-]+$/i.test(board)) throw new Error("Recruitee board must be the name before .recruitee.com");
  return getJson<{ offers?: RcOffer[] }>(f, `https://${board}.recruitee.com/api/offers/`);
}
async function readRecruitee(f: Fetcher, s: JobSource): Promise<FoundAd[]> {
  const d = await recruiteeOffers(f, s.board);
  return (d.offers ?? []).map((o) => {
    const location = o.location || [o.city, o.country].filter(Boolean).join(", ");
    const text = [o.description, o.requirements].filter(Boolean).map((x) => htmlToText(x!)).join("\n\n");
    return { source: "recruitee", source_id: `${s.board}:${o.id}`, company: s.company || o.company_name || s.board, title: o.title, location, url: o.careers_url || `https://${s.board}.recruitee.com/o/${o.slug ?? o.id}`, posted_at: o.published_at ?? null, text, remote: !!o.remote || isRemote(location) };
  });
}

// ---------------------------------------------------------------- Switzerland
const CH_PLACES = [
  "switzerland", "schweiz", "suisse", "svizzera", "swiss", "zurich", "zürich", "zuerich", "geneva", "genève", "geneve", "genf", "basel", "bâle", "bern", "berne",
  "lausanne", "zug", "lugano", "lucerne", "luzern", "st. gallen", "st gallen", "sankt gallen", "winterthur", "schaffhausen", "aarau", "fribourg", "freiburg im üechtland",
  "neuchâtel", "neuchatel", "biel", "bienne", "thun", "chur", "sion", "schlieren", "wallisellen", "rotkreuz", "baar", "dübendorf", "opfikon", "glattbrugg", "kloten",
  "thalwil", "horgen", "rapperswil", "nyon", "vevey", "montreux", "yverdon", "allschwil", "pratteln", "muttenz", "zollikon", "küsnacht", "meilen", "uster", "solothurn",
  "olten", "bellinzona", "locarno", "martigny", "renens", "ecublens", "epalinges", "plan-les-ouates", "meyrin", "carouge", "cham", "steinhausen", "root", "emmen", "kriens",
];
const CH_RE = new RegExp(`(^|[^\\p{L}])(${CH_PLACES.map((p) => p.replace(/[.]/g, "\\.")).join("|")})(?=$|[^\\p{L}])`, "iu");
/** A location in Switzerland: a Swiss place or the country in one of its languages, or the code CH. */
export function isSwiss(location: string | null | undefined, country?: string | null): boolean {
  if (country && /^(ch|che|switzerland)$/i.test(country.trim())) return true;
  const l = location ?? "";
  return CH_RE.test(l) || /(^|[,(\s])CH($|[),\s])/.test(l);
}
function countryName(c?: string): string {
  return c && c.toLowerCase() === "ch" ? "Switzerland" : (c ?? "").toUpperCase();
}

// ---------------------------------------------------------------- Details, probes

/** Reads the ad text of one ad whose board lists jobs without it. */
export async function adDetails(f: Fetcher, src: JobSource, ad: FoundAd): Promise<FoundAd> {
  if (ad.text) return ad;
  if (src.kind === "workday") return workdayDetails(f, src.board, ad);
  const id = ad.source_id.slice(src.board.length + 1);
  if (src.kind === "greenhouse") {
    const j = await getJson<GhJob>(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(src.board)}/jobs/${encodeURIComponent(id)}`);
    return { ...ad, text: j.content ? htmlToText(j.content) : "" };
  }
  if (src.kind === "smartrecruiters") {
    const j = await getJson<SrDetail>(f, `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(src.board)}/postings/${encodeURIComponent(id)}`);
    const secs = j.jobAd?.sections ?? {};
    const text = ["jobDescription", "qualifications", "additionalInformation", "companyDescription"]
      .map((k) => secs[k])
      .filter((x) => x?.text)
      .map((x) => `${x!.title ?? ""}\n${htmlToText(x!.text!)}`.trim())
      .join("\n\n");
    return { ...ad, text, url: j.postingUrl || ad.url };
  }
  return ad;
}

export type Probe = { total: number; swiss: number; company?: string };
/** How many jobs a board has, and how many of them are in Switzerland. Light requests only. */
export async function probeBoard(f: Fetcher, kind: BoardKind, board: string): Promise<Probe> {
  if (kind === "greenhouse") {
    const d = await getJson<{ jobs: GhJob[] }>(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}/jobs`);
    const jobs = d.jobs ?? [];
    const swiss = jobs.filter((j) => isSwiss(j.location?.name)).length;
    let company: string | undefined;
    if (swiss) company = (await getJson<{ name?: string }>(f, `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(board)}`).catch(() => ({ name: undefined }))).name;
    return { total: jobs.length, swiss, company };
  }
  if (kind === "lever") {
    const jobs = await readLever(f, { kind, board, company: "" });
    return { total: jobs.length, swiss: jobs.filter((j) => isSwiss(j.location)).length };
  }
  if (kind === "ashby") {
    const d = await getJson<{ jobs: (AshbyJob & { address?: { postalAddress?: { addressCountry?: string } } })[] }>(f, `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(board)}`);
    const jobs = (d.jobs ?? []).filter((j) => j.isListed !== false);
    const swiss = jobs.filter((j) => isSwiss([j.location, ...(j.secondaryLocations ?? []).map((x) => x.location)].join(" · "), j.address?.postalAddress?.addressCountry)).length;
    return { total: jobs.length, swiss };
  }
  if (kind === "smartrecruiters") {
    const base = `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(board)}/postings?limit=1`;
    const all = await getJson<{ totalFound?: number; content?: SrPosting[] }>(f, base);
    if (!all.totalFound) return { total: 0, swiss: 0 };
    const ch = await getJson<{ totalFound?: number; content?: SrPosting[] }>(f, `${base}&country=ch`);
    return { total: all.totalFound, swiss: ch.totalFound ?? 0, company: all.content?.[0]?.company?.name };
  }
  if (kind === "workable") {
    const d = await workableList(f, board, false);
    const jobs = d.jobs ?? [];
    return { total: jobs.length, swiss: jobs.filter((j) => isSwiss([j.city, j.state].join(", "), j.country)).length, company: d.name };
  }
  if (kind === "personio") {
    const pos = await personioFeed(f, board);
    return { total: pos.length, swiss: pos.filter((p) => isSwiss(p.offices.join(" · "))).length };
  }
  if (kind === "recruitee") {
    const d = await recruiteeOffers(f, board);
    const offers = d.offers ?? [];
    return { total: offers.length, swiss: offers.filter((o) => isSwiss(o.location || o.city, o.country_code)).length, company: offers[0]?.company_name };
  }
  throw new Error(`unknown board kind ${kind}`);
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

export async function readSource(f: Fetcher, s: JobSource, keywords: string[], opts: { adzuna?: AdzunaKeys; country?: string } = {}): Promise<FoundAd[]> {
  if (s.kind === "adzuna") return readAdzuna(f, s, keywords, opts.adzuna);
  if (s.kind === "greenhouse") return readGreenhouse(f, s);
  if (s.kind === "lever") return readLever(f, s);
  if (s.kind === "ashby") return readAshby(f, s);
  if (s.kind === "workday") return readWorkday(f, s, keywords);
  if (s.kind === "smartrecruiters") return readSmartRecruiters(f, s, opts.country);
  if (s.kind === "workable") return readWorkable(f, s);
  if (s.kind === "personio") return readPersonio(f, s);
  if (s.kind === "recruitee") return readRecruitee(f, s);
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
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com" || host === "api.smartrecruiters.com") {
    const board = host === "api.smartrecruiters.com" ? parts[2] : parts[0];
    return board ? { kind: "smartrecruiters", board, company: name(board) } : null;
  }
  if (host === "apply.workable.com" || host === "www.workable.com") {
    const board = host === "www.workable.com" ? (parts[0] === "api" ? parts[2] : undefined) : parts[0] !== "j" ? parts[0] : undefined;
    return board ? { kind: "workable", board: board.toLowerCase(), company: name(board) } : null;
  }
  if (/^[a-z0-9-]+\.jobs\.personio\.(de|com)$/.test(host)) return { kind: "personio", board: host, company: name(host.split(".")[0]) };
  if (/^[a-z0-9-]+\.recruitee\.com$/.test(host) && !/^(www|api|app|careers)\./.test(host)) {
    const board = host.split(".")[0];
    return { kind: "recruitee", board, company: name(board) };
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
