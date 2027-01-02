import { z } from "zod";
import { titleSimilarity } from "@/lib/alert-import";
import { extractAd } from "@/lib/extract-ad";
import { normalize } from "@/lib/grounding";
import { adDetails, readSource, type FoundAd, type JobSource } from "@/lib/job-sources";
import { fetchPublicPage } from "@/lib/safe-fetch";
import { prettify } from "@/lib/search-run";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({ foundId: z.string().uuid() });
/** Sites whose pages Belegfit doesn't read: their terms forbid automated access. */
const NOT_READ = new Set(["linkedin", "indeed", "jobsch"]);

/**
 * The full text of an ad that came from an alert email. LinkedIn, Indeed and jobs.ch pages aren't
 * read: the same job is looked for on the employer's own job board instead (the companies
 * discovery found, and the employers you follow). Other links are read like Check a job does.
 */
export async function POST(req: Request) {
  try {
    const { db } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Bad request.");
    const { data: row, error } = await db.from("found_jobs").select("id, source, company, title, location, url, reasons").eq("id", parsed.data.foundId).single();
    if (error || !row) throw new HttpError(404, "That ad is no longer in your inbox.");

    let hit: { text: string; url: string; company?: string } | null = null;
    if (!NOT_READ.has(row.source) && row.url) {
      const page = await fetchPublicPage(row.url).catch(() => null);
      const ad = page ? extractAd(page.html) : null;
      if (ad && page) hit = { text: ad.text, url: page.finalUrl };
    }
    if (!hit && row.company) hit = await onEmployerBoard(db, row.company, row.title);
    if (!hit) return Response.json({ found: false });

    await db
      .from("found_jobs")
      .update({ ad: hit.text.slice(0, 40_000), url: hit.url, ...(hit.company && !row.company ? { company: hit.company } : {}), reasons: { ...(row.reasons ?? {}), matched: [], missing: [], partial: false, via: "alert" } })
      .eq("id", row.id);
    return Response.json({ found: true, text: hit.text, url: hit.url });
  } catch (e) {
    return errorResponse(e);
  }
}

async function onEmployerBoard(db: Awaited<ReturnType<typeof userClient>>["db"], company: string, title: string): Promise<{ text: string; url: string; company?: string } | null> {
  const word = normalize(company).split(" ").find((w) => w.length >= 3);
  if (!word) return null;
  const like = `%${word.replace(/[%_]/g, "")}%`;
  const [{ data: boards }, { data: search }] = await Promise.all([
    db.from("company_boards").select("kind, board, company").not("status", "in", "(gone,hidden)").or(`company.ilike.${like},board.ilike.${like}`).limit(6),
    db.from("saved_searches").select("sources").order("created_at").limit(1).maybeSingle(),
  ]);
  const followed = (((search?.sources as JobSource[] | undefined) ?? []) as JobSource[]).filter((s) => s.kind !== "adzuna" && normalize(`${s.company} ${s.board}`).includes(word));
  const candidates: JobSource[] = [...followed, ...((boards ?? []) as { kind: JobSource["kind"]; board: string; company: string | null }[]).map((b) => ({ kind: b.kind, board: b.board, company: b.company || prettify(b.board) }))].slice(0, 6);
  for (const src of candidates) {
    let ads: FoundAd[] = [];
    try {
      ads = await readSource(fetch, src, [title]);
    } catch {
      continue;
    }
    const best = ads.map((a) => ({ a, sim: titleSimilarity(a.title, title) })).sort((x, y) => y.sim - x.sim)[0];
    if (!best || best.sim < 0.75) continue;
    const full = await adDetails(fetch, src, best.a).catch(() => best.a);
    if (full.text.length >= 200) return { text: full.text, url: full.url, company: src.company };
  }
  return null;
}
