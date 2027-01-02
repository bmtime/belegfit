import { errorResponse, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** Which search sources are set up on the server. Says only yes or no, never a key. */
export async function POST(req: Request) {
  try {
    await userClient(req);
    return Response.json({ adzuna: !!(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY) });
  } catch (e) {
    return errorResponse(e);
  }
}
