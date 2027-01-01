import type { z } from "zod";
import { mockRespond } from "./mock";

export type LlmCall = { task: string; system: string; user: string };

export interface Llm {
  /** e.g. "gemini:gemini-3.8-flash" */
  name: string;
  /** Returns raw text from the model. */
  complete(call: LlmCall): Promise<string>;
  /** Tokens used so far by this instance, where the provider reports them. */
  usage?: Usage;
}

export type Usage = { input: number; output: number; calls: number };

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
  const usage: Usage = { input: 0, output: 0, calls: 0 };
  return {
    name: `gemini:${model}`,
    usage,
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
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      };
      usage.input += body.usageMetadata?.promptTokenCount ?? 0;
      usage.output += (body.usageMetadata?.candidatesTokenCount ?? 0) + (body.usageMetadata?.thoughtsTokenCount ?? 0);
      usage.calls++;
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

/**
 * A model deployed in Microsoft Foundry (Azure OpenAI), through its OpenAI-compatible v1 API.
 * The endpoint can be given as the resource URL in any of its forms; the deployment name is what
 * you named the model when you deployed it.
 */
export function azureBase(endpoint: string): string {
  let u = endpoint.trim().replace(/\/+$/, "");
  u = u.replace(/\/api\/projects\/[^/]+.*$/i, ""); // a Foundry project URL
  u = u.replace(/\/openai(\/v1)?(\/.*)?$/i, ""); // already ends in /openai or /openai/v1/...
  if (!/^https:\/\//i.test(u)) throw new Error("AZURE_OPENAI_ENDPOINT should start with https://");
  return `${u}/openai/v1`;
}

function azure(chosen?: string): Llm {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const key = process.env.AZURE_OPENAI_API_KEY;
  const deployment = chosen || azureDeployments()[0];
  if (!endpoint) throw new Error("AZURE_OPENAI_ENDPOINT is not set. Copy it from the model's page in Foundry.");
  if (!key) throw new Error("AZURE_OPENAI_API_KEY is not set.");
  if (!deployment) throw new Error("AZURE_DEPLOYMENTS is not set. List your deployment names from Foundry, e.g. gpt-6-luna,gpt-5.6-terra.");
  const base = azureBase(endpoint);
  // Reasoning models think before answering. "low" keeps a fit check well inside the time limit;
  // set AZURE_REASONING_EFFORT to minimal, medium or high to change it, or "off" for models without reasoning.
  const effortSetting = (process.env.AZURE_REASONING_EFFORT ?? "").trim().toLowerCase();
  let effort: string | null = effortSetting === "off" ? null : effortSetting || "low";
  const usage: Usage = { input: 0, output: 0, calls: 0 };
  return {
    name: `azure:${deployment}`,
    usage,
    async complete({ task, system, user }) {
      const t0 = Date.now();
      const send = () =>
        fetch(`${base}/chat/completions`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "api-key": key },
          // No temperature: reasoning models reject it. JSON mode keeps answers parseable.
          body: JSON.stringify({
            model: deployment,
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: { type: "json_object" },
            max_completion_tokens: 16000,
            ...(effort ? { reasoning_effort: effort } : {}),
          }),
          signal: AbortSignal.timeout(150_000),
        });
      let res = await send();
      // A model without reasoning rejects the setting: drop it and ask again.
      if (res.status === 400 && effort) {
        const text = await res.clone().text();
        if (/reasoning_effort/i.test(text)) {
          effort = null;
          res = await send();
        }
      }
      console.log(`[llm] azure:${deployment} ${task} ${res.status} ${Date.now() - t0} ms`);
      if (res.status === 429) {
        const wait = res.headers.get("retry-after");
        throw new Error(`Azure rate limit reached${wait ? `; try again in ${wait} s` : ""}. Raise the deployment's tokens-per-minute in Foundry if this keeps happening.`);
      }
      if (res.status === 401 || res.status === 403) throw new Error("Azure refused the key. Check AZURE_OPENAI_API_KEY and AZURE_OPENAI_ENDPOINT belong to the same resource.");
      if (res.status === 404) throw new Error(`Azure can't find a deployment called "${deployment}" at this endpoint. Check the names in AZURE_DEPLOYMENTS.`);
      if (!res.ok) throw new Error(`Azure error ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as {
        choices?: { message?: { content?: string | null }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      // Output includes reasoning tokens, which are billed as output.
      usage.input += body.usage?.prompt_tokens ?? 0;
      usage.output += body.usage?.completion_tokens ?? 0;
      usage.calls++;
      const c = body.choices?.[0];
      if (c?.finish_reason === "content_filter") throw new Error("Azure's content filter blocked this answer. Try again, or check the ad text.");
      if (c?.finish_reason === "length") throw new Error("The answer was cut off (token limit). Try again, or use a lower AZURE_REASONING_EFFORT.");
      const text = c?.message?.content ?? "";
      if (!text) throw new Error("Azure returned an empty answer.");
      return text;
    },
  };
}

/** No model at all: a crude keyword matcher, for tests and for trying the app without keys. */
function mock(): Llm {
  const usage: Usage = { input: 0, output: 0, calls: 0 };
  return {
    name: "mock",
    usage,
    complete: async (call) => {
      usage.calls++;
      usage.input += Math.ceil((call.system.length + call.user.length) / 4);
      const out = mockRespond(call);
      usage.output += Math.ceil(out.length / 4);
      return out;
    },
  };
}

/** Azure deployments you can pick: AZURE_DEPLOYMENTS (comma-separated), else AZURE_OPENAI_DEPLOYMENT. The first is the default. */
export function azureDeployments(): string[] {
  const list = (process.env.AZURE_DEPLOYMENTS ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const one = process.env.AZURE_OPENAI_DEPLOYMENT?.trim();
  return [...new Set([...(one ? [one] : []), ...list])];
}

export type ModelChoice = { id: string; label: string; isDefault: boolean };

/** The models this server is set up for. Ids look like "azure:gpt-6-luna" or "gemini". */
/**
 * Optional prices per million tokens, for cost in Evals: MODEL_PRICES="gpt-6-luna=1.25/10,gpt-5.6-terra=0.3/2.5"
 * (input/output, in your currency). Names are the deployment name, or "gemini" / "ollama".
 */
export function modelPrices(): Record<string, { input: number; output: number }> {
  const out: Record<string, { input: number; output: number }> = {};
  for (const part of (process.env.MODEL_PRICES ?? "").split(",")) {
    const m = part.trim().match(/^([^=]+)=([\d.]+)\/([\d.]+)$/);
    if (m) out[m[1].trim()] = { input: Number(m[2]), output: Number(m[3]) };
  }
  return out;
}

export function availableModels(): ModelChoice[] {
  const def = process.env.LLM_PROVIDER ?? "gemini";
  const out: { id: string; label: string }[] = [];
  if (process.env.AZURE_OPENAI_ENDPOINT && process.env.AZURE_OPENAI_API_KEY) {
    for (const d of azureDeployments()) out.push({ id: `azure:${d}`, label: d });
  }
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_MODEL) out.push({ id: "gemini", label: `${process.env.GEMINI_MODEL} (Gemini)` });
  if (process.env.OLLAMA_MODEL) out.push({ id: "ollama", label: `${process.env.OLLAMA_MODEL} (Ollama)` });
  if (def === "mock" || !out.length) out.push({ id: "mock", label: "Offline test model (no AI)" });
  const defaultId = def === "azure" ? out.find((m) => m.id.startsWith("azure:"))?.id : out.find((m) => m.id === def)?.id;
  return out.map((m) => ({ ...m, isDefault: m.id === (defaultId ?? out[0].id) }));
}

/**
 * The model for one request: the one picked in the app (header x-belegfit-model) if this
 * server offers it, otherwise the default. Unknown names are ignored, never passed on.
 */
export function llmFor(req: Request): Llm {
  const asked = req.headers.get("x-belegfit-model")?.trim();
  const models = availableModels();
  const pick = models.find((m) => m.id === asked) ?? models.find((m) => m.isDefault) ?? models[0];
  if (pick.id.startsWith("azure:")) return azure(pick.id.slice("azure:".length));
  return getLlm(pick.id);
}

/** One of the models this server offers, by its id (as in availableModels), or null. */
export function llmForModel(id: string): Llm | null {
  const pick = availableModels().find((m) => m.id === id);
  if (!pick) return null;
  return pick.id.startsWith("azure:") ? azure(pick.id.slice("azure:".length)) : getLlm(pick.id);
}

export function getLlm(provider = process.env.LLM_PROVIDER ?? "gemini"): Llm {
  switch (provider) {
    case "gemini":
      return gemini();
    case "ollama":
      return ollama();
    case "azure":
      return azure();
    case "mock":
      return mock();
    default:
      throw new Error(`Unknown LLM_PROVIDER "${provider}". Use azure, gemini, ollama or mock.`);
  }
}
