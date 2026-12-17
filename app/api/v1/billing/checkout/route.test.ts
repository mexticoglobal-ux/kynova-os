// The checkout (ADR-0041, ADR-0044): who may start one, what the browser can never decide (price, destination, provider order) and what happens when a provider is off. The real checkout
// service runs; the session, the database and the providers are fakes. No network.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckoutDeps } from "@/lib/integrations/payments/checkout";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getUser: vi.fn(),
  bootstrap: vi.fn(),
  deps: vi.fn(),
  prepare: vi.fn(),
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
  membershipCheckoutDepsFromEnv: mocks.deps,
  prepareMembershipSubscriptionFromEnv: mocks.prepare,
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const MERCHANT = "0x742d35Cc6634C0532925a3b844Bc9e7595f8fE00";
const TOKEN = "0xc2132D05D31c914a87C6611C10748AEb04B58e8F";
const call = (
  body: unknown,
  headers: Record<string, string> = { origin: ORIGIN, "content-type": "application/json" },
) =>
  POST(
    new NextRequest(`${ORIGIN}/api/v1/billing/checkout`, {
      method: "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

let checkout: CheckoutDeps;
const fakeDeps = (over: Partial<CheckoutDeps> = {}): CheckoutDeps => ({
  makaPayAsset: () => ({ token: TOKEN, chainId: "137", merchant: MERCHANT }),
  storeOrder: vi.fn(async () => undefined),
  createMakaPayLink: vi.fn(async () => ({
    ok: true as const,
    url: "https://app.makapay.io/pay/abc",
  })),
  paypalReady: () => true,
  createPayPalOrder: vi.fn(async () => ({
    ok: true as const,
    orderId: "PAYPAL-ORDER-123",
    url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-123",
  })),
  linkPayPalOrder: vi.fn(async () => undefined),
  now: () => new Date("2026-12-04T12:00:00Z"),
  ...over,
});

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://test.supabase.co", publishableKey: "test-key" });
  mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  mocks.bootstrap
    .mockReset()
    .mockResolvedValue({ memberships: [{ tenantId: TENANT, role: "owner" }] });
  mocks.prepare.mockReset().mockResolvedValue("00000000-0000-4000-8000-0000000000d1");
  checkout = fakeDeps();
  mocks.deps.mockReset().mockImplementation(() => checkout);
});

describe("POST /api/v1/billing/checkout", () => {
  it("needs a signed-in user and the site's own origin", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401 } });
    expect((await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" })).status).toBe(
      401,
    );
    mocks.getUser.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    expect(
      (
        await call(
          { tenantId: TENANT, planCode: "starter", provider: "paypal" },
          { origin: "https://evil.test", "content-type": "application/json" },
        )
      ).status,
    ).toBe(403);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("refuses a body that is not a company, a plan and a provider", async () => {
    for (const body of [
      "no es json",
      {},
      { tenantId: "x", planCode: "starter", provider: "paypal" },
      { tenantId: TENANT, planCode: "Starter!", provider: "paypal" },
      { tenantId: TENANT, planCode: "starter", provider: "stripe" },
      { tenantId: TENANT, planCode: "starter" },
    ]) {
      expect((await call(body)).status).toBe(400);
    }
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(checkout.storeOrder).not.toHaveBeenCalled();
  });

  it.each(["member", "viewer"])(
    "lets a %s of the company start nothing, and a person of another company either",
    async (role) => {
      mocks.bootstrap.mockResolvedValue({ memberships: [{ tenantId: TENANT, role }] });
      expect(
        (await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" })).status,
      ).toBe(403);
      mocks.bootstrap.mockResolvedValue({
        memberships: [{ tenantId: "00000000-0000-4000-8000-0000000000b2", role: "owner" }],
      });
      expect(
        (await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" })).status,
      ).toBe(403);
      expect(mocks.prepare).not.toHaveBeenCalled();
      expect(checkout.storeOrder).not.toHaveBeenCalled();
    },
  );

  it("sells only the self-serve plans of the catalog, never a custom or unknown one", async () => {
    for (const planCode of ["enterprise", "gold", "platinum-plus"])
      expect(
        (await call({ tenantId: TENANT, planCode, provider: "paypal" })).status,
        planCode,
      ).toBe(400);
    expect(mocks.prepare).not.toHaveBeenCalled();
  });

  it("starts nothing for a provider with no checkout, and nothing while a provider is not ready: no subscription is prepared and nobody is asked", async () => {
    for (const provider of ["tilopay", "dlocal"])
      expect(
        (await call({ tenantId: TENANT, planCode: "starter", provider })).status,
        provider,
      ).toBe(409);
    checkout = fakeDeps({ paypalReady: () => false });
    expect((await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" })).status).toBe(
      503,
    );
    checkout = fakeDeps({ makaPayAsset: () => null });
    expect(
      (await call({ tenantId: TENANT, planCode: "starter", provider: "makapay" })).status,
    ).toBe(503);
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(checkout.storeOrder).not.toHaveBeenCalled();
    expect(checkout.createPayPalOrder).not.toHaveBeenCalled();
    expect(checkout.createMakaPayLink).not.toHaveBeenCalled();
  });

  it("prices from the server's catalog and ignores any amount, destination, currency or order the browser sends", async () => {
    const response = await call({
      tenantId: TENANT,
      planCode: "professional",
      provider: "paypal",
      amount: "1.00",
      amountMinor: 1,
      currency: "CRC",
      merchant: "0xmio",
      token: "native",
      providerOrderId: "PAYPAL-FALSO-1",
    });
    expect(response.status).toBe(201);
    const [stored] = vi.mocked(checkout.storeOrder).mock.calls[0] ?? [];
    if (!stored) throw new Error("no order was stored");
    expect(stored).toMatchObject({
      tenantId: TENANT,
      provider: "paypal",
      planCode: "professional",
      amountMinor: 59_900,
      currency: "USD",
      asset: null,
    });
    expect(stored.orderRef).toMatch(/^kv_[A-Za-z0-9_-]{24,64}$/);
    expect(checkout.createPayPalOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "599.00", orderRef: stored.orderRef }),
    );
    expect(checkout.linkPayPalOrder).toHaveBeenCalledWith(stored.orderRef, "PAYPAL-ORDER-123");
    expect(await response.json()).toMatchObject({
      amountMinor: 59_900,
      currency: "USD",
      checkoutUrl: expect.stringContaining("paypal.com"),
    });
  });

  it("stores the order BEFORE the provider is asked, and for MakaPay sends the company's own destination, not the browser's", async () => {
    const order: string[] = [];
    checkout = fakeDeps({
      storeOrder: vi.fn(async () => {
        order.push("store");
      }),
      createMakaPayLink: vi.fn(async () => {
        order.push("provider");
        return { ok: true as const, url: "https://app.makapay.io/pay/abc" };
      }),
    });
    const response = await call({
      tenantId: TENANT,
      planCode: "starter",
      provider: "makapay",
      merchant: "0xmio",
      token: "native",
      chainId: "1",
    });
    expect(response.status).toBe(201);
    expect(order).toEqual(["store", "provider"]);
    expect(vi.mocked(checkout.storeOrder).mock.calls[0]?.[0].asset).toEqual({
      token: TOKEN,
      chainId: "137",
      merchant: MERCHANT,
      amount: "249.00",
    });
    expect(JSON.stringify(await response.json())).not.toMatch(new RegExp(`${MERCHANT}|${TOKEN}`));
  });

  it("gives no link when the order cannot be stored or the provider fails, and says so with a code", async () => {
    checkout = fakeDeps({
      storeOrder: vi.fn(async () => {
        throw new Error("db");
      }),
    });
    let response = await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" });
    expect([response.status, await response.json()]).toEqual([503, { error: "order_not_stored" }]);
    expect(checkout.createPayPalOrder).not.toHaveBeenCalled();
    checkout = fakeDeps({
      createPayPalOrder: vi.fn(async () => ({
        ok: false as const,
        error: "provider_unavailable" as const,
      })),
    });
    response = await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" });
    expect([response.status, await response.json()]).toEqual([
      503,
      { error: "provider_unavailable" },
    ]);
    checkout = fakeDeps({
      linkPayPalOrder: vi.fn(async () => {
        throw new Error("db");
      }),
    });
    response = await call({ tenantId: TENANT, planCode: "starter", provider: "paypal" });
    expect(response.status).toBe(503);
  });
});
