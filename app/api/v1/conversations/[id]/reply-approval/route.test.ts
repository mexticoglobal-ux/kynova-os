import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ config: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/db/supabase-spike", () => ({
  getSupabaseSpikeConfig: mocks.config,
  createSupabaseSpikeServerClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "00000000-0000-4000-8000-0000000000b1";
const CONVERSATION = "00000000-0000-4000-8000-0000000000c1";
const INBOUND = "00000000-0000-4000-8000-0000000000c2";
const call = (body: unknown) =>
  POST(
    new NextRequest(`${ORIGIN}/api/v1/conversations/${CONVERSATION}/reply-approval`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: CONVERSATION }) },
  );

beforeEach(() => {
  mocks.config.mockReset().mockReturnValue({ url: "https://x.supabase.co", publishableKey: "k" });
  mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  mocks.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === "session_bootstrap")
      return {
        data: { memberships: [{ tenantId: TENANT, name: "Nova", role: "member" }] },
        error: null,
      };
    if (name === "request_customer_reply_approval") return { data: INBOUND, error: null };
    return { data: null, error: { code: "PGRST202" } };
  });
});

describe("POST /api/v1/conversations/:id/reply-approval", () => {
  it("allows a writer to request human approval and never sends", async () => {
    const response = await call({
      tenantId: TENANT,
      expectedInboundMessageId: INBOUND,
      text: "Claro, abrimos a las nueve.",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      approvalRequestId: INBOUND,
      status: "pending_human_approval",
      sent: false,
    });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "session_bootstrap",
      "request_customer_reply_approval",
    ]);
  });

  it("requires a writer and accepts no extra or invalid fields", async () => {
    mocks.rpc.mockImplementation(async (name: string) =>
      name === "session_bootstrap"
        ? {
            data: { memberships: [{ tenantId: TENANT, name: "Nova", role: "viewer" }] },
            error: null,
          }
        : { data: null, error: null },
    );
    expect(
      (await call({ tenantId: TENANT, expectedInboundMessageId: INBOUND, text: "Respuesta" }))
        .status,
    ).toBe(403);
    expect(
      (await call({ tenantId: TENANT, expectedInboundMessageId: "bad", text: "Respuesta" })).status,
    ).toBe(400);
    expect(
      (
        await call({
          tenantId: TENANT,
          expectedInboundMessageId: INBOUND,
          text: "Respuesta",
          send: true,
        })
      ).status,
    ).toBe(400);
  });
});
