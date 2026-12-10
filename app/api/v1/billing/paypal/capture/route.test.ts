// The buyer's return, as the server sees it (ADR-0044): only a signed-in owner or admin of the company that owns the stored order may ask for its capture, and the answer never
// activates anything by itself: the ledger does. Fake session, fake database, fake PayPal functions. No network.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getUser: vi.fn(),
  bootstrap: vi.fn(),
  orderFor: vi.fn(),
  capture: vi.fn(),
}));
vi.mock("@/lib/db/supabase-spike", () => ({
  getSupabaseSpikeConfig: mocks.config,
  createSupabaseSpikeServerClient: async () => ({ auth: { getUser: mocks.getUser } }),
}));
vi.mock("@/lib/db/backend", () => ({
  BackendError: class BackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  createBackend: () => ({ bootstrap: mocks.bootstrap }),
}));
vi.mock("@/lib/integrations/payments/server", () => ({
  membershipOrderForPayPalCaptureFromEnv: mocks.orderFor,
  capturePayPalMembershipOrderFromEnv: mocks.capture,
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000b2";
const PAYPAL_ORDER = "PAYPAL-ORDER-123";
const stored = (over: Record<string, unknown> = {}) => ({
  tenantId: TENANT,
  subscriptionId: "s1",
  orderRef: "kv_abcdefghijklmnopqrstuvwx",
  planCode: "starter",
  amountMinor: 24_900,
  currency: "USD",
  status: "open",
  expiresAt: "2999-01-01T00:00:00.000Z",
  ...over,
});
const answer = (over: Record<string, unknown> = {}) => ({
  ok: true,
  answer: {
    disposition: "applied",
    duplicate: false,
    reason: null,
    tenantId: TENANT,
    grossMinor: 24_900,
    ...over,
  },
});
const call = (
  body: unknown,
  headers: Record<string, string> = { origin: ORIGIN, "content-type": "application/json" },
) =>
  POST(
    new NextRequest(`${ORIGIN}/api/v1/billing/paypal/capture`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://test.supabase.co", publishableKey: "test-key" });
  mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  mocks.bootstrap
    .mockReset()
    .mockResolvedValue({ memberships: [{ tenantId: TENANT, role: "owner" }] });
  mocks.orderFor.mockReset().mockResolvedValue(stored());
  mocks.capture.mockReset().mockResolvedValue(answer());
});

describe("POST /api/v1/billing/paypal/capture", () => {
  it("needs a signed-in user, the site's own origin and a PayPal order id, and touches nothing otherwise", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    expect((await call({ providerOrderId: PAYPAL_ORDER })).status).toBe(401);
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    expect(
      (
        await call(
          { providerOrderId: PAYPAL_ORDER },
          { origin: "https://evil.test", "content-type": "application/json" },
        )
      ).status,
    ).toBe(403);
    for (const body of [
      "no es json",
      {},
      { providerOrderId: 7 },
      { providerOrderId: "../x" },
      { providerOrderId: "a" },
    ])
      expect((await call(body)).status).toBe(400);
    expect(mocks.orderFor).not.toHaveBeenCalled();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("takes the company from the stored order, never from the body", async () => {
    mocks.orderFor.mockResolvedValue(stored({ tenantId: OTHER }));
    expect((await call({ providerOrderId: PAYPAL_ORDER, tenantId: TENANT })).status).toBe(403);
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("does not capture an order of another company, and says only that it is not allowed", async () => {
    mocks.orderFor.mockResolvedValue(stored({ tenantId: OTHER }));
    const response = await call({ providerOrderId: PAYPAL_ORDER });
    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain(OTHER);
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("does not capture for a plain member or a viewer, even of the right company", async () => {
    for (const role of ["member", "viewer"]) {
      mocks.bootstrap.mockResolvedValue({ memberships: [{ tenantId: TENANT, role }] });
      expect((await call({ providerOrderId: PAYPAL_ORDER })).status, role).toBe(403);
    }
    mocks.bootstrap.mockResolvedValue({ memberships: [{ tenantId: TENANT, role: "admin" }] });
    expect((await call({ providerOrderId: PAYPAL_ORDER })).status).toBe(200);
    expect(mocks.capture).toHaveBeenCalledTimes(1);
  });

  it("answers 404 for an order KYNOVA never stored, and 409 for a cancelled or expired one, without asking PayPal", async () => {
    mocks.orderFor.mockResolvedValueOnce(null);
    expect((await call({ providerOrderId: PAYPAL_ORDER })).status).toBe(404);
    mocks.orderFor.mockResolvedValueOnce(stored({ status: "cancelled" }));
    expect((await call({ providerOrderId: PAYPAL_ORDER })).status).toBe(409);
    mocks.orderFor.mockResolvedValueOnce(stored({ expiresAt: "2000-01-01T00:00:00.000Z" }));
    expect((await call({ providerOrderId: PAYPAL_ORDER })).status).toBe(409);
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("lets a paid order be read again, so a repeated return gives the same answer", async () => {
    mocks.orderFor.mockResolvedValue(
      stored({ status: "paid", expiresAt: "2000-01-01T00:00:00.000Z" }),
    );
    mocks.capture.mockResolvedValue(answer({ duplicate: true }));
    const response = await call({ providerOrderId: PAYPAL_ORDER });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ disposition: "applied", duplicate: true });
  });

  it("answers with the ledger's disposition only: no amounts, no company, no payment id", async () => {
    const body = await (await call({ providerOrderId: PAYPAL_ORDER })).json();
    expect(Object.keys(body as Record<string, unknown>).sort()).toEqual([
      "disposition",
      "duplicate",
      "reason",
    ]);
  });

  it.each([
    ["not_approved", 409],
    ["order_mismatch", 409],
    ["provider_unavailable", 503],
    ["not_configured", 503],
  ])("turns %s into %i and activates nothing", async (error, status) => {
    mocks.capture.mockResolvedValue({ ok: false, error });
    const response = await call({ providerOrderId: PAYPAL_ORDER });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error });
  });
});
