import { describe, expect, it, vi } from "vitest";
import { workersAiAdapter } from "./adapters";
import type { AdapterCall } from "./types";

const callOf = (overrides: Partial<AdapterCall> = {}): AdapterCall => ({
  key: "",
  model: "@cf/zai-org/glm-4.7-flash",
  prompt: { system: "system instructions", user: "test input" },
  maxOutputTokens: 900,
  signal: new AbortController().signal,
  fetchImpl: fetch,
  ...overrides,
});

describe("Cloudflare Workers AI adapter", () => {
  it("routes the model call through the configured Gateway without logging or caching", async () => {
    const run = vi.fn(async () => ({
      response: '{"hook":"Inicio","development":"Paso uno","closing":"Comenta"}',
      usage: { prompt_tokens: 42, completion_tokens: 18 },
    }));
    const result = await workersAiAdapter.complete(
      callOf({
        workersAi: { run },
        gatewayId: "preview-gateway",
      }),
    );

    expect(run).toHaveBeenCalledWith(
      "@cf/zai-org/glm-4.7-flash",
      {
        messages: [
          { role: "system", content: "system instructions" },
          { role: "user", content: "test input" },
        ],
        max_tokens: 900,
        stream: false,
      },
      { gateway: { id: "preview-gateway", skipCache: true, collectLog: false } },
    );
    expect(result).toEqual({
      text: '{"hook":"Inicio","development":"Paso uno","closing":"Comenta"}',
      usage: { inputTokens: 42, outputTokens: 18 },
      finishReason: null,
    });
  });

  it("fails closed when the Worker AI binding is missing", async () => {
    await expect(workersAiAdapter.complete(callOf())).rejects.toMatchObject({
      kind: "notConfigured",
    });
  });

  it("rejects a response without model text", async () => {
    await expect(
      workersAiAdapter.complete(
        callOf({
          workersAi: { run: vi.fn(async () => ({ response: "" })) },
        }),
      ),
    ).rejects.toMatchObject({ kind: "parse" });
  });
});
