import type { z } from "zod";
import { mockRespond } from "./mock";

export type LlmCall = { task: string; system: string; user: string };

export interface Llm {
  /** e.g. "gemini:gemini-3.8-flash" */
  name: string;
  /** Returns raw text from the model. */
  complete(call: LlmCall): Promise<string>;
}

export type JsonResult<T> = { data: T; ms: number; model: string; retried: boolean };

/**
 * Asks for JSON, parses and validates it with a zod schema.
 * On a bad answer it retries once, telling the model what was wrong.
 */
export async function askJson<T>(llm: Llm, call: LlmCall, schema: z.ZodType<T>): Promise<JsonResult<T>> {
  const t0 = Date.now();
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const user =
      attempt === 0
        ? call.user
        : `${call.user}\n\nYour previous answer was rejected: ${lastError}\nReturn valid JSON only, in the exact shape asked for.`;
    const raw = await llm.complete({ ...call, user });
    try {
      const parsed = schema.safeParse(parseJsonLoose(raw));
      if (parsed.success) {
        return { data: parsed.data, ms: Date.now() - t0, model: llm.name, retried: attempt > 0 };
      }
      lastError = parsed.error.issues
        .slice(0, 5)
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
    } catch (e) {
      lastError = `not valid JSON (${(e as Error).message})`;
    }
  }
  throw new Error(`${call.task}: the model did not return valid JSON after a retry. Last problem: ${lastError}`);
}

/** Accepts JSON wrapped in ```json fences or with text around it. */
export function parseJsonLoose(raw: string): unknown {
  const s = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(s);
  } catch {
    const start = s.indexOf("{");
    const end = s.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(s.slice(start, end + 1));
    throw new Error("no JSON object found");
  }
}

function gemini(): Llm {
  const key = process.env.GEMINI_API_KEY;
  const model = process.env.GEMINI_MODEL;
  if (!key) throw new Error("GEMINI_API_KEY is not set.");
  if (!model) throw new Error("GEMINI_MODEL is not set. Copy the model id from Google AI Studio.");
  return {
    name: `gemini:${model}`,
    async complete({ system, user }) {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
          }),
        },
      );
      if (res.status === 429) throw new Error("Gemini rate limit reached. Wait a minute and try again.");
      if (!res.ok) throw new Error(`Gemini error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
      if (!text) throw new Error("Gemini returned an empty answer.");
      return text;
    },
  };
}

function ollama(): Llm {
  const url = (process.env.OLLAMA_URL ?? "http://localhost:11434").replace(/\/$/, "");
  const model = process.env.OLLAMA_MODEL;
  if (!model) throw new Error("OLLAMA_MODEL is not set.");
  return {
    name: `ollama:${model}`,
    async complete({ system, user }) {
      const res = await fetch(`${url}/api/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          stream: false,
          format: "json",
          options: { temperature: 0.2 },
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as { message?: { content?: string } };
      return body.message?.content ?? "";
    },
  };
}

/** No model at all: a crude keyword matcher, for tests and for trying the app without keys. */
function mock(): Llm {
  return { name: "mock", complete: async (call) => mockRespond(call) };
}

export function getLlm(provider = process.env.LLM_PROVIDER ?? "gemini"): Llm {
  switch (provider) {
    case "gemini":
      return gemini();
    case "ollama":
      return ollama();
    case "mock":
      return mock();
    default:
      throw new Error(`Unknown LLM_PROVIDER "${provider}". Use gemini, ollama or mock.`);
  }
}
