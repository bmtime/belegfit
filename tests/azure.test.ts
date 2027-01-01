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
    expect(body).toMatchObject({ model: "gpt-small", response_format: { type: "json_object" } });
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
