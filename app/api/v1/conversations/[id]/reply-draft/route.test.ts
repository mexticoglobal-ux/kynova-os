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
const MEMBERSHIP = (role: string) => ({ tenantId: TENANT, name: "Nova", role });
const MESSAGE = {
  id: "m1",
  createdAt: "2026-12-01T10:00:00.000Z",
  direction: "in",
  senderKind: "contact",
  contentType: "text",
  body: "¿Cuál es el horario?",
  payload: {},
  deliveryStatus: "sent",
};
const call = (body: unknown) =>
  POST(
    new NextRequest(`${ORIGIN}/api/v1/conversations/${CONVERSATION}/reply-draft`, {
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
      return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
    if (name === "list_conversations")
      return { data: [{ id: CONVERSATION, kind: "contact", status: "open" }], error: null };
    if (name === "list_messages") return { data: [MESSAGE], error: null };
    if (name === "whatsapp_reply_blocked") return { data: false, error: null };
    return { data: null, error: { code: "PGRST202" } };
  });
});

describe("POST /api/v1/conversations/:id/reply-draft", () => {
  it("requires an authenticated writer and rejects client-supplied facts", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    expect((await call({ tenantId: TENANT })).status).toBe(401);
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    mocks.rpc.mockImplementation(async (name: string) =>
      name === "session_bootstrap"
        ? { data: { memberships: [MEMBERSHIP("viewer")] }, error: null }
        : { data: [], error: null },
    );
    expect((await call({ tenantId: TENANT })).status).toBe(403);
    expect((await call({ tenantId: TENANT, verifiedFacts: "Invented facts" })).status).toBe(400);
  });

  it("returns a rules fallback that requires human approval and never calls a model", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const response = await call({ tenantId: TENANT });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      source: "rules",
      reason: "not_configured",
      result: { status: "draft", requiresHumanApproval: true },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "session_bootstrap",
      "list_conversations",
      "list_messages",
      "whatsapp_reply_blocked",
    ]);
    fetchSpy.mockRestore();
  });

  it("returns the id of the latest customer text, ignoring later system events", async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "session_bootstrap")
        return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
      if (name === "list_conversations")
        return { data: [{ id: CONVERSATION, kind: "contact", status: "open" }], error: null };
      if (name === "whatsapp_reply_blocked") return { data: false, error: null };
      if (name === "list_messages")
        return {
          data: [
            MESSAGE,
            {
              ...MESSAGE,
              id: "event-1",
              direction: "system",
              senderKind: "system",
              contentType: "event",
              body: "Mensaje entrante procesado",
            },
          ],
          error: null,
        };
      return { data: null, error: { code: "PGRST202" } };
    });
    const response = await call({ tenantId: TENANT });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      conversationId: CONVERSATION,
      basedOnMessageId: "m1",
      source: "rules",
    });
  });

  it("tells a message over the limit apart from nothing pending, calling no model either way", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const thread = (...messages: unknown[]) =>
      mocks.rpc.mockReset().mockImplementation(async (name: string) => {
        if (name === "session_bootstrap")
          return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
        if (name === "list_conversations")
          return { data: [{ id: CONVERSATION, kind: "contact", status: "open" }], error: null };
        if (name === "list_messages") return { data: messages, error: null };
        return { data: null, error: { code: "PGRST202" } };
      });
    const refusal = async () => {
      const response = await call({ tenantId: TENANT });
      return [response.status, await response.json()];
    };
    const long = { ...MESSAGE, body: "x".repeat(1_201) };

    thread(long);
    expect(await refusal()).toEqual([409, { error: "message_too_long" }]);
    // only reads: nothing is appended, sent or reserved
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "session_bootstrap",
      "list_conversations",
      "list_messages",
    ]);
    thread(long, { ...MESSAGE, id: "m2", body: "¿Lo vieron?" });
    expect(await refusal()).toEqual([409, { error: "message_too_long" }]);
    thread(long, { ...MESSAGE, id: "m2", direction: "out", senderKind: "user", body: "Sí" });
    expect(await refusal()).toEqual([409, { error: "no_pending_customer_message" }]);
    thread();
    expect(await refusal()).toEqual([409, { error: "no_pending_customer_message" }]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each([
    [true, 409, "customer_opted_out"],
    [null, 503, "unavailable"],
  ])("drafts nothing when the opt-out check answers %s", async (answer, status, error) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "session_bootstrap")
        return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
      if (name === "list_conversations")
        return { data: [{ id: CONVERSATION, kind: "contact", status: "open" }], error: null };
      if (name === "list_messages") return { data: [MESSAGE], error: null };
      if (name === "whatsapp_reply_blocked") return { data: answer, error: null };
      return { data: null, error: { code: "PGRST202" } };
    });
    const response = await call({ tenantId: TENANT });
    expect([response.status, await response.json()]).toEqual([status, { error }]);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("refuses closed conversations and threads without a latest customer message", async () => {
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "session_bootstrap")
        return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
      if (name === "list_conversations")
        return { data: [{ id: CONVERSATION, kind: "contact", status: "closed" }], error: null };
      return { data: [{ ...MESSAGE, direction: "out", senderKind: "nex" }], error: null };
    });
    expect((await call({ tenantId: TENANT })).status).toBe(409);

    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === "session_bootstrap")
        return { data: { memberships: [MEMBERSHIP("owner")] }, error: null };
      if (name === "list_conversations")
        return { data: [{ id: CONVERSATION, kind: "contact", status: "open" }], error: null };
      return { data: [{ ...MESSAGE, direction: "out", senderKind: "nex" }], error: null };
    });
    expect((await call({ tenantId: TENANT })).status).toBe(409);
  });
});
