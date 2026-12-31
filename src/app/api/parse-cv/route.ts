import { MAX_CV_BYTES, parseCvFile } from "@/lib/parse-cv";
import { errorResponse, HttpError, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 30;

/** Reads the text from an uploaded CV (PDF, Word or text). No AI involved. */
export async function POST(req: Request) {
  try {
    await userClient(req);
    const form = await req.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") throw new HttpError(400, "No file received.");
    if (file.size > MAX_CV_BYTES) throw new HttpError(413, "That file is over 4 MB. Save a smaller copy, for example without photos.");
    try {
      const parsed = await parseCvFile(new Uint8Array(await file.arrayBuffer()), file.name, file.type);
      return Response.json(parsed);
    } catch (e) {
      throw new HttpError(422, (e as Error).message);
    }
  } catch (e) {
    return errorResponse(e);
  }
}
