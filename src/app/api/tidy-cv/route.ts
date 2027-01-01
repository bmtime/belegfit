import { z } from "zod";
import { askJson, llmFor } from "@/lib/llm";
import { verifyTidyLines } from "@/lib/parse-cv";
import { tidyCvPrompt } from "@/lib/prompts";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.object({ text: z.string().min(50).max(30_000) });
const Out = z.object({ lines: z.array(z.string()) });

/** Reorganises a messy CV into one point per line, then checks every line against the original. */
export async function POST(req: Request) {
  try {
    await userClient(req);
    const parsed = Body.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(400, "The CV text is too short or too long.");
    const llm = llmFor(req);
    const r = await askJson(llm, { task: "tidy-cv", system: tidyCvPrompt.system, user: tidyCvPrompt.user(parsed.data.text) }, Out);
    const { kept, dropped } = verifyTidyLines(parsed.data.text, r.data.lines);
    if (kept.length < 3) throw new HttpError(422, "The tidy-up didn't work on this CV. Keep the text as it is, or fix it by hand.");
    return Response.json({ text: kept.join("\n"), dropped, ms: r.ms, model: r.model });
  } catch (e) {
    return errorResponse(e);
  }
}
