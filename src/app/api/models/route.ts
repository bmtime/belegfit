import { availableModels } from "@/lib/llm";
import { errorResponse, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** The models this deployment can use. Names only: no endpoints or keys. */
export async function GET(req: Request) {
  try {
    await userClient(req);
    return Response.json({ models: availableModels() });
  } catch (e) {
    return errorResponse(e);
  }
}
