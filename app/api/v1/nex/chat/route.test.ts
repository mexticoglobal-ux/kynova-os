import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  getCloudflareContext: vi.fn(),
  createBudgetStore: vi.fn(),
  createCall: vi.fn(),
  groundReply: vi.fn((_messages: unknown, reply: string) => reply),
  controlled: { fits: vi.fn(), budget: { reserve: vi.fn() }, ask: vi.fn() },
}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: mocks.getCloudflareContext }));
vi.mock("@/lib/db/supabase-spike", () => ({
  getSupabaseSpikeConfig: mocks.config,
  createSupabaseSpikeServerClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));
vi.mock("@/lib/ai/nex-chat", () => ({
  NEX_CHAT_AI: { model: "gw-fast-1" },
  chatActivatedFor: (env: Record<string, string | undefined>, tenantId: string) =>
    env.NEX_AI_CHAT_TENANT === tenantId,
  createAiBudgetServerStore: mocks.createBudgetStore,
  createNexChatCall: mocks.createCall,
  groundNexChatReply: mocks.groundReply,
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "10000000-0000-4000-8000-000000000001";
const REQUEST_ID = "20000000-0000-4000-8000-000000000002";
const payload = {
  tenantId: TENANT,
  requestId: REQUEST_ID,
  messages: [{ role: "user", text: "Ayúdame a ordenar mis prioridades" }],
};
const post = (body: unknown) =>
  new NextRequest(`${ORIGIN}/api/v1/nex/chat`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const call = (body: unknown) => POST(post(body), { params: Promise.resolve({}) });
const session = (role: string, tenantId = TENANT) => ({
  data: {
    userId: "user-a",
    email: null,
    displayName: "Ana",
    memberships: [{ tenantId, name: "Empresa A", slug: null, role }],
  },
  error: null,
});

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://x.supabase.co", publishableKey: "test-key" });
  mocks.getUser
    .mockReset()
    .mockResolvedValue({ data: { user: { id: "user-a", email: null } }, error: null });
  mocks.rpc.mockReset().mockResolvedValue(session("owner"));
  mocks.getCloudflareContext
    .mockReset()
    .mockResolvedValue({ env: { NEX_AI_CHAT_TENANT: TENANT, AI: {}, AI_GATEWAY_ID: "default" } });
  mocks.createBudgetStore.mockReset();
  mocks.controlled.fits.mockReset().mockReturnValue(true);
  mocks.controlled.budget.reserve.mockReset().mockResolvedValue(true);
  mocks.controlled.ask
    .mockReset()
    .mockResolvedValue("Claro. Empecemos por el objetivo principal de su negocio.");
  mocks.createCall.mockReset().mockReturnValue({
    controlled: mocks.controlled,
    prompt: { system: "instructions", user: "conversation" },
  });
  mocks.groundReply.mockReset().mockImplementation((_messages, reply) => reply);
});

describe("POST /api/v1/nex/chat", () => {
  it("rejects invalid input, unauthenticated users, other companies and viewers", async () => {
    expect((await call({ ...payload, messages: [] })).status).toBe(400);
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
    expect((await call(payload)).status).toBe(401);
    mocks.rpc.mockResolvedValueOnce(session("owner", "30000000-0000-4000-8000-000000000003"));
    expect((await call(payload)).status).toBe(403);
    mocks.rpc.mockResolvedValueOnce(session("viewer"));
    expect((await call(payload)).status).toBe(403);
  });

  it("does not call a model unless the single-tenant switch, Worker binding and budget are ready", async () => {
    mocks.getCloudflareContext.mockResolvedValueOnce({ env: { AI: {} } });
    expect((await call(payload)).status).toBe(503);
    expect(mocks.createCall).not.toHaveBeenCalled();
    mocks.getCloudflareContext.mockResolvedValueOnce({ env: { NEX_AI_CHAT_TENANT: TENANT } });
    expect((await call(payload)).status).toBe(503);
    mocks.controlled.budget.reserve.mockResolvedValueOnce(false);
    expect((await call(payload)).status).toBe(429);
    expect(mocks.controlled.ask).not.toHaveBeenCalled();
  });

  it("uses one budgeted model call and returns its text", async () => {
    const response = await call(payload);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      reply: "Claro. Empecemos por el objetivo principal de su negocio.",
      source: "workers-ai",
      model: "gw-fast-1",
    });
    expect(mocks.createBudgetStore).toHaveBeenCalled();
    expect(mocks.createCall).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, requestedBy: "user-a", requestId: REQUEST_ID }),
    );
    expect(mocks.controlled.budget.reserve).toHaveBeenCalledOnce();
    expect(mocks.controlled.ask).toHaveBeenCalledOnce();
    expect(mocks.groundReply).toHaveBeenCalledWith(
      payload.messages,
      "Claro. Empecemos por el objetivo principal de su negocio.",
      undefined,
    );
  });

  it("rejects an over-cap prompt before reserving budget or calling the model", async () => {
    mocks.controlled.fits.mockReturnValueOnce(false);

    const response = await call(payload);

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: "input_too_large" });
    expect(mocks.controlled.budget.reserve).not.toHaveBeenCalled();
    expect(mocks.controlled.ask).not.toHaveBeenCalled();
  });

  it("does not serve the prompt while it is still a draft", async () => {
    mocks.createCall.mockReturnValueOnce(null);
    expect((await call(payload)).status).toBe(503);
    expect(mocks.controlled.budget.reserve).not.toHaveBeenCalled();
    expect(mocks.controlled.ask).not.toHaveBeenCalled();
  });

  it("returns a controlled error for a provider failure or invalid answer", async () => {
    mocks.controlled.ask.mockRejectedValueOnce(new Error("timeout"));
    expect((await call(payload)).status).toBe(502);
    mocks.controlled.ask.mockResolvedValueOnce(" ".repeat(10));
    expect((await call(payload)).status).toBe(502);
  });
});
