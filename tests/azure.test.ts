import { afterEach, describe, expect, it, vi } from "vitest";
import { azureBase, getLlm } from "../src/lib/llm";

describe("Azure provider", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("accepts the endpoint in any of the forms Foundry shows", () => {
    for (const e of [
      "https://belegfit.openai.azure.com/",
      "https://belegfit.openai.azure.com/openai/v1/",
      "https://belegfit.openai.azure.com/openai/deployments/x/chat/completions?api-version=1",
      "https://belegfit.services.ai.azure.com/api/projects/test-ai-proj",
    ]) {
      expect(azureBase(e)).toMatch(/^https:\/\/belegfit\.(openai|services\.ai)\.azure\.com\/openai\/v1$/);
    }
    expect(() => azureBase("belegfit.openai.azure.com")).toThrow(/https/);
  });

  it("sends JSON mode with the deployment name and the key, and reads the answer", async () => {
    vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://belegfit.openai.azure.com/");
    vi.stubEnv("AZURE_OPENAI_API_KEY", "test-key");
    vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "gpt-small");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] })));
    vi.stubGlobal("fetch", fetchMock);
    const llm = getLlm("azure");
    expect(llm.name).toBe("azure:gpt-small");
    expect(await llm.complete({ task: "t", system: "s", user: "u" })).toBe('{"ok":true}');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://belegfit.openai.azure.com/openai/v1/chat/completions");
    expect((init.headers as Record<string, string>)["api-key"]).toBe("test-key");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ model: "gpt-small", response_format: { type: "json_object" }, reasoning_effort: "low" });
    expect(body.temperature).toBeUndefined();
  });

  it("explains common errors", async () => {
    vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://belegfit.openai.azure.com/");
    vi.stubEnv("AZURE_OPENAI_API_KEY", "k");
    vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "nope");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    await expect(getLlm("azure").complete({ task: "t", system: "s", user: "u" })).rejects.toThrow(/deployment called "nope"/);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 429, headers: { "retry-after": "20" } })));
    await expect(getLlm("azure").complete({ task: "t", system: "s", user: "u" })).rejects.toThrow(/20 s/);
  });
});

describe("model picker", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("lists configured models, default first choice, and ignores unknown picks", async () => {
    const { availableModels, llmFor } = await import("../src/lib/llm");
    vi.stubEnv("LLM_PROVIDER", "azure");
    vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://belegfit.services.ai.azure.com/openai/v1");
    vi.stubEnv("AZURE_OPENAI_API_KEY", "k");
    vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "");
    vi.stubEnv("AZURE_DEPLOYMENTS", "gpt-6-luna, gpt-5.6-terra");
    vi.stubEnv("GEMINI_API_KEY", "g");
    vi.stubEnv("GEMINI_MODEL", "gemini-x");
    const ms = availableModels();
    expect(ms.map((m) => m.id)).toEqual(["azure:gpt-6-luna", "azure:gpt-5.6-terra", "gemini"]);
    expect(ms.find((m) => m.isDefault)?.id).toBe("azure:gpt-6-luna");
    const req = (h?: string) => new Request("http://x", { headers: h ? { "x-belegfit-model": h } : {} });
    expect(llmFor(req()).name).toBe("azure:gpt-6-luna");
    expect(llmFor(req("azure:gpt-5.6-terra")).name).toBe("azure:gpt-5.6-terra");
    expect(llmFor(req("gemini")).name).toBe("gemini:gemini-x");
    expect(llmFor(req("azure:something-else")).name).toBe("azure:gpt-6-luna");
  });
});
