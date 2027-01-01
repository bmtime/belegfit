import { availableModels, modelPrices } from "@/lib/llm";
import { errorResponse, userClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** The models this deployment can use. Names only: no endpoints or keys. */
export async function GET(req: Request) {
  try {
    await userClient(req);
    const prices = modelPrices();
    // Prices are keyed by deployment name (or "gemini" / "ollama").
    return Response.json({ models: availableModels().map((m) => ({ ...m, price: prices[m.id.replace(/^azure:/, "")] ?? null })) });
  } catch (e) {
    return errorResponse(e);
  }
}
