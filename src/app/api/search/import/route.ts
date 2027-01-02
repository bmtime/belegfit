import { z } from "zod";
import { extractAlertJobs } from "@/lib/alert-import";
import { looseJobKey } from "@/lib/duplicates";
import { adUrlKey, passesFilters } from "@/lib/job-search";
import { llmFor } from "@/lib/llm";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({ html: z.string().max(2_000_000).optional(), text: z.string().max(400_000).optional() });

/** Adds the jobs in a pasted job alert email to the Job inbox. */
export async function POST(req: Request) {
  try {
    const { db, user } = await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success || !(parsed.data.html || parsed.data.text)?.trim()) throw new HttpError(400, "Paste a job alert email first.");
    const { data: search } = await db.from("saved_searches").select("id, exclude").order("created_at").limit(1).maybeSingle();

    const { jobs, links } = await extractAlertJobs(llmFor(req), parsed.data);
    if (!jobs.length) throw new HttpError(422, links ? "Found links but no job ads in that email." : "Found no job ads. Copy the whole email from your mail app (select all, copy) and paste it here.");

    const [{ data: foundRows }, { data: jobRows }] = await Promise.all([db.from("found_jobs").select("source, source_id, company, title, url"), db.from("jobs").select("id, url, company, title")]);
    const found = (foundRows ?? []) as { source: string; source_id: string; company: string | null; title: string; url: string | null }[];
    const have = new Set(found.map((f) => `${f.source}|${f.source_id}`));
    const haveKey = new Set(found.map((f) => looseJobKey(f.company, f.title)));
    const haveUrl = new Set(found.filter((f) => f.url).map((f) => adUrlKey(f.url!)));
    const js = (jobRows ?? []) as { id: string; url: string | null; company: string | null; title: string | null }[];
    const jobByKey = new Map(js.map((j) => [looseJobKey(j.company, j.title), j.id]));
    const jobByUrl = new Map(js.filter((j) => j.url).map((j) => [adUrlKey(j.url!), j.id]));
    const exclude = ((search?.exclude as string[] | undefined) ?? []);

    let already = 0;
    let excluded = 0;
    const rows = [];
    for (const j of jobs) {
      if (exclude.length && !passesFilters({ title: j.title, location: "", remote: true }, { keywords: [], exclude, places: [], remote_ok: true, languages: [] }).keep) {
        excluded++;
        continue;
      }
      const key = looseJobKey(j.company, j.title);
      if (have.has(`${j.source}|${j.source_id}`) || (j.company && haveKey.has(key)) || (j.url && haveUrl.has(adUrlKey(j.url)))) {
        already++;
        continue;
      }
      const job_id = (j.url && jobByUrl.get(adUrlKey(j.url))) || (j.company ? jobByKey.get(key) : undefined) || null;
      have.add(`${j.source}|${j.source_id}`);
      haveKey.add(key);
      rows.push({
        user_id: user.id,
        search_id: search?.id ?? null,
        source: j.source,
        source_id: j.source_id.slice(0, 300),
        company: j.company || null,
        title: j.title,
        location: j.location || null,
        url: j.url,
        ad: null,
        score: null,
        reasons: { matched: [], missing: [], partial: true, via: "alert" },
        status: job_id ? "saved" : "new",
        job_id,
      });
    }
    if (rows.length) {
      const ins = await db.from("found_jobs").upsert(rows, { onConflict: "user_id,source,source_id", ignoreDuplicates: true });
      if (ins.error) throw new HttpError(400, ins.error.message);
    }
    return Response.json({ added: rows.filter((r) => r.status === "new").length, inJobs: rows.filter((r) => r.status === "saved").length, already, excluded, read: jobs.length });
  } catch (e) {
    return errorResponse(e);
  }
}
