import { z } from "zod";
import { extractAd } from "@/lib/extract-ad";
import { fetchPublicPage } from "@/lib/safe-fetch";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 20;

const Body = z.object({ url: z.string().min(8).max(2000) });

/** Reads a job ad from a link. No AI involved, so it costs nothing. */
export async function POST(req: Request) {
  try {
    await userClient(req); // signed-in users only
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "Give a link to the job ad.");
    let page;
    try {
      page = await fetchPublicPage(parsed.data.url);
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
    const ad = extractAd(page.html);
    if (!ad) {
      throw new HttpError(422, "Couldn't find the ad text on that page. It may load with JavaScript or need a sign-in. Copy the text and paste it instead.");
    }
    return Response.json({ text: ad.text, source: ad.source, url: page.finalUrl });
  } catch (e) {
    return errorResponse(e);
  }
}
