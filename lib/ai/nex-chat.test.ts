import { describe, expect, it, vi } from "vitest";
import { chatActivatedFor, createNexChatCall, NEX_CHAT_AI } from "./nex-chat";
import { loadPrompt } from "./prompts";

const TENANT = "10000000-0000-4000-8000-000000000001";
const USER = "20000000-0000-4000-8000-000000000002";

describe("NEX chat AI pilot", () => {
  it("activates for only the configured tenant", () => {
    expect(chatActivatedFor({ NEX_AI_CHAT_TENANT: TENANT }, TENANT)).toBe(true);
    expect(chatActivatedFor({ NEX_AI_CHAT_TENANT: TENANT }, USER)).toBe(false);
    expect(chatActivatedFor({}, TENANT)).toBe(false);
  });

  it("uses only the active approved prompt with the registered model", () => {
    const reserve = vi.fn().mockResolvedValue(true);
    const settle = vi.fn().mockResolvedValue(null);
    const release = vi.fn().mockResolvedValue(true);
    const run = vi.fn();
    const call = createNexChatCall({
      store: { reserve, settle, release },
      tenantId: TENANT,
      requestedBy: USER,
      requestId: "30000000-0000-4000-8000-000000000003",
      messages: [{ role: "user", text: "Mi empresa está empezando" }],
      env: {},
      executor: { workersAi: { run }, gatewayId: "default" },
    });
    expect(NEX_CHAT_AI).toMatchObject({
      purposeId: "chat.reply",
      model: "gw-fast-1",
      timeoutMs: 60_000,
      outputCap: 700,
    });
    const prompt = loadPrompt(NEX_CHAT_AI.promptId);
    expect(prompt?.status).toBe("active");
    expect(call?.prompt.system).toBe(prompt?.instructions);
    expect(call?.prompt.user).toContain("Mi empresa está empezando");
    expect(run).not.toHaveBeenCalled();
  });
});
