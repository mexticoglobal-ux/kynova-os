/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures: a missing record must fail the test loudly */
// The public door of the membership providers, end to end through the real handler, adapters and server wiring: fake keys, a fake PayPal, a fake database. No network, no Supabase.
// The rule under test: a notification that is not verified (wrong signature, wrong provider, provider off, unreadable) never reaches the database, so it can neither activate a membership
// nor leave anything for the Partners program to pay a commission on (the Partners bridge reads only what the ledger APPLIED, and nothing calls it from here).
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerAnswer } from "@/lib/contracts/membership-payments";

const db = vi.hoisted(() => ({
  applyMembershipPayment: vi.fn(),
  recordMembershipAdjustment: vi.fn(),
  membershipOrderForPayPalCapture: vi.fn(),
  createMembershipOrder: vi.fn(),
  linkPayPalMembershipOrder: vi.fn(),
  prepareMembershipSubscription: vi.fn(),
}));
vi.mock("@/lib/db/membership-billing", () => db);
vi.mock("@/lib/db/core-clients", () => ({
  SupabaseClients: class {
    async serviceClient() {
      return { fake: "service client" };
    }
  },
}));

import { noticeHash } from "@/lib/integrations/payments/webhook-handler";
import * as route from "./route";

const SIGNING_KEY = "fake-signing-key";
const MERCHANT = "0x742d35Cc6634C0532925a3b844Bc9e7595f8fE00";
const TOKEN = "0xc2132D05D31c914a87C6611C10748AEb04B58e8F";
const REF = "kv_abcdefghijklmnopqrstuvwx";
const MAKAPAY_ENV = {
  KYNOVA_MEMBERSHIP_PROVIDERS: "makapay",
  MAKAPAY_API_KEY: "fake-api-key",
  MAKAPAY_WEBHOOK_SIGNING_KEY: SIGNING_KEY,
  MAKAPAY_MERCHANT_ADDRESS: MERCHANT,
  MAKAPAY_CHAIN_ID: "137",
  MAKAPAY_TOKEN_ADDRESS: TOKEN,
};
const PAYPAL_ENV = {
  KYNOVA_MEMBERSHIP_PROVIDERS: "paypal",
  PAYPAL_CLIENT_ID: "fake-id",
  PAYPAL_CLIENT_SECRET: "fake-secret",
  PAYPAL_WEBHOOK_ID: "fake-webhook",
  PAYPAL_ENVIRONMENT: "sandbox",
};

const applied = (over: Partial<LedgerAnswer> = {}): LedgerAnswer => ({
  duplicate: false,
  disposition: "applied",
  reason: null,
  tenantId: "t1",
  paymentId: "mp_1",
  kind: "payment",
  grossMinor: 24_900,
  currency: "USD",
  occurredAt: "2026-12-04T12:00:00.000Z",
  periodStartsAt: "2026-12-04T12:00:00.000Z",
  planCode: "starter",
  fullyReversed: false,
  ...over,
});
const setEnv = (vars: Record<string, string>) => {
  for (const name of Object.keys(process.env))
    if (/^(KYNOVA_MEMBERSHIP_PROVIDERS|MAKAPAY_|PAYPAL_)/.test(name)) vi.stubEnv(name, "");
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
};
const call = (provider: string, body: string, headers: Record<string, string> = {}) =>
  route.POST(
    new NextRequest(`https://app.test/api/v1/billing/webhooks/${provider}`, {
      method: "POST",
      body,
      headers,
    }),
    { params: Promise.resolve({ provider }) },
  );
const databaseTouched = () => Object.values(db).some((fn) => fn.mock.calls.length > 0);

const makaPayBody = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: "payment.completed",
    paymentId: "mp_1",
    orderId: REF,
    merchant: MERCHANT,
    amount: "249.00",
    token: TOKEN,
    chainId: 137,
    status: "completed",
    transactionHash: `0x${"a".repeat(64)}`,
    timestamp: Date.parse("2026-12-04T12:00:00Z"),
    ...over,
  });
const makaPaySigned = (body: string, key = SIGNING_KEY) => ({
  "x-signature": createHash("sha256")
    .update(body + key)
    .digest("hex"),
});

/** PayPal in memory: it confirms or refuses the signature, and serves one order. Every call is recorded. */
function fakePayPal(verdict: "SUCCESS" | "FAILURE" | "down") {
  const calls: string[] = [];
  const order = {
    id: "PAYPAL-ORDER-123",
    status: "APPROVED",
    intent: "CAPTURE",
    purchase_units: [{ custom_id: REF, amount: { currency_code: "USD", value: "249.00" } }],
  };
  let current: Record<string, unknown> = order;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push(`${method} ${new URL(url).pathname}`);
    if (url.endsWith("/v1/oauth2/token")) return Response.json({ access_token: "fake-token" });
    if (url.endsWith("/v1/notifications/verify-webhook-signature"))
      return verdict === "down"
        ? new Response("{}", { status: 503 })
        : Response.json({ verification_status: verdict });
    if (method === "POST" && url.endsWith("/capture")) {
      current = {
        ...order,
        status: "COMPLETED",
        purchase_units: [
          {
            ...order.purchase_units[0],
            payments: {
              captures: [
                {
                  id: "CAPTURE-1",
                  status: "COMPLETED",
                  amount: { currency_code: "USD", value: "249.00" },
                  create_time: "2026-12-04T12:00:00Z",
                },
              ],
            },
          },
        ],
      };
      return Response.json(current);
    }
    if (url.includes("/v2/checkout/orders/")) return Response.json(current);
    return Response.json({}, { status: 404 });
  });
  return { calls, captures: () => calls.filter((item) => item.endsWith("/capture")).length };
}
const paypalHeaders = {
  "paypal-auth-algo": "SHA256withRSA",
  "paypal-cert-url": "https://api.sandbox.paypal.com/v1/notifications/certs/CERT-1",
  "paypal-transmission-id": "t-1",
  "paypal-transmission-sig": "sig",
  "paypal-transmission-time": "2026-12-04T12:00:01Z",
};
const approvedEvent = JSON.stringify({
  id: "WH-APPROVED-1",
  event_type: "CHECKOUT.ORDER.APPROVED",
  resource: { id: "PAYPAL-ORDER-123" },
});
const completedEvent = JSON.stringify({
  id: "WH-COMPLETED-1",
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  resource: {
    id: "CAPTURE-1",
    status: "COMPLETED",
    custom_id: REF,
    amount: { currency_code: "USD", value: "249.00" },
    create_time: "2026-12-04T12:00:00Z",
  },
});

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockReset();
  db.applyMembershipPayment.mockResolvedValue(applied());
  db.membershipOrderForPayPalCapture.mockResolvedValue({
    tenantId: "t1",
    subscriptionId: "s1",
    orderRef: REF,
    planCode: "starter",
    amountMinor: 24_900,
    currency: "USD",
    status: "open",
    expiresAt: "2999-01-01T00:00:00.000Z",
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the door itself", () => {
  it("accepts POST only", () => {
    expect(
      Object.keys(route).filter((name) => ["GET", "PUT", "PATCH", "DELETE", "HEAD"].includes(name)),
    ).toEqual([]);
  });

  it("answers 404 for a provider KYNOVA does not collect with, and 503 for each one that is not switched on", async () => {
    setEnv({});
    expect((await call("stripe", "{}")).status).toBe(404);
    for (const provider of ["makapay", "paypal", "tilopay", "dlocal"])
      expect((await call(provider, "{}", makaPaySigned("{}"))).status, provider).toBe(503);
    expect(databaseTouched()).toBe(false);
  });

  it("keeps Tilopay and dLocal off even when they are named: nothing verifies their notifications", async () => {
    setEnv({ ...MAKAPAY_ENV, KYNOVA_MEMBERSHIP_PROVIDERS: "makapay,tilopay,dlocal" });
    for (const provider of ["tilopay", "dlocal"])
      expect(
        (await call(provider, makaPayBody(), makaPaySigned(makaPayBody()))).status,
        provider,
      ).toBe(503);
    expect(databaseTouched()).toBe(false);
  });
});

describe("MakaPay: only a verified notification reaches the ledger", () => {
  beforeEach(() => setEnv(MAKAPAY_ENV));

  it("refuses a missing, wrong or stale signature, a tampered body and a signature made with another key", async () => {
    const body = makaPayBody();
    const stale = makaPaySigned(makaPayBody({ amount: "1.00" }));
    for (const headers of [
      {},
      { "x-signature": "no-es-hex" },
      { "x-signature": "0".repeat(64) },
      makaPaySigned(body, "otra-llave"),
      stale,
    ])
      expect((await call("makapay", body, headers)).status).toBe(401);
    expect(databaseTouched()).toBe(false);
  });

  it("refuses a body that is not what it says it is even when it is signed, and a body that is not JSON", async () => {
    for (const body of [
      "no es json",
      makaPayBody({ amount: "-5" }),
      makaPayBody({ orderId: "a" }),
      makaPayBody({ merchant: "0x1" }),
      JSON.stringify({ event: "payment.completed" }),
    ]) {
      expect((await call("makapay", body, makaPaySigned(body))).status, body.slice(0, 40)).toBe(
        400,
      );
    }
    expect(databaseTouched()).toBe(false);
  });

  it("applies a verified completed payment once, answers without figures and hashes the facts of the payment", async () => {
    const body = makaPayBody();
    const response = await call("makapay", body, makaPaySigned(body));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "applied", duplicate: false });
    expect(db.applyMembershipPayment).toHaveBeenCalledTimes(1);
    expect(db.applyMembershipPayment.mock.calls[0]![3]).toBe(
      await noticeHash(db.applyMembershipPayment.mock.calls[0]![2]),
    );
    expect(db.applyMembershipPayment.mock.calls[0]![3]).toMatch(/^[0-9a-f]{64}$/);
    expect(db.applyMembershipPayment.mock.calls[0]![2]).toMatchObject({
      orderRef: REF,
      paymentId: "mp_1",
      amountMinor: null,
      asset: { token: TOKEN, chainId: "137", merchant: MERCHANT, amount: "249.00" },
    });
  });

  it("takes the company, plan and price from nothing the notification says: it sends the order reference and the asset, and the database decides", async () => {
    const body = makaPayBody({
      tenantId: "t-otra",
      subscriptionId: "s-otra",
      planCode: "business",
      amountMinor: 1,
    });
    await call("makapay", body, makaPaySigned(body));
    const sent = JSON.stringify(db.applyMembershipPayment.mock.calls[0]![2]);
    expect(sent).not.toMatch(/t-otra|s-otra|business/);
  });

  it("turns a repeated delivery into the same answer, and what the database refuses into answers that do not retry forever", async () => {
    const body = makaPayBody();
    db.applyMembershipPayment
      .mockResolvedValueOnce(applied())
      .mockResolvedValueOnce(applied({ duplicate: true }));
    expect(await (await call("makapay", body, makaPaySigned(body))).json()).toEqual({
      status: "applied",
      duplicate: false,
    });
    expect(await (await call("makapay", body, makaPaySigned(body))).json()).toEqual({
      status: "applied",
      duplicate: true,
    });
    for (const [disposition, status] of [
      ["unknown_order", 404],
      ["conflict", 409],
      ["mismatch", 200],
      ["held", 200],
      ["duplicate_order_payment", 200],
    ] as const) {
      db.applyMembershipPayment.mockResolvedValueOnce(applied({ disposition }));
      expect((await call("makapay", body, makaPaySigned(body))).status, disposition).toBe(status);
    }
  });

  it("sends the SAME hash for a redelivery that only changes the timestamp or the field order, and another for different facts", async () => {
    const hashOf = async (body: string) => {
      db.applyMembershipPayment.mockClear();
      await call("makapay", body, makaPaySigned(body));
      return db.applyMembershipPayment.mock.calls[0]![3] as string;
    };
    const first = await hashOf(makaPayBody());
    expect(await hashOf(makaPayBody({ timestamp: Date.parse("2026-12-04T12:00:07Z") }))).toBe(
      first,
    );
    const reordered = JSON.stringify(
      Object.fromEntries(Object.entries(JSON.parse(makaPayBody())).reverse()),
    );
    expect(await hashOf(reordered)).toBe(first);
    for (const different of [
      { amount: "250.00" },
      { orderId: "kv_otraorden00000000000000" },
      { token: "native" },
      { chainId: 1 },
      { merchant: "0x0000000000000000000000000000000000000001" },
      { paymentId: "mp_2" },
    ]) {
      expect(await hashOf(makaPayBody(different)), JSON.stringify(different)).not.toBe(first);
    }
  });

  it("asks the provider to try again when the database fails, and never leaks why", async () => {
    db.applyMembershipPayment.mockRejectedValue(new Error("connection string postgres://secret"));
    const body = makaPayBody();
    const response = await call("makapay", body, makaPaySigned(body));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toMatch(/postgres|secret/);
  });

  it("ignores failed and expired attempts, and leaves a completed payment without its transaction for a person", async () => {
    for (const [body, status] of [
      [makaPayBody({ event: "payment.failed", status: "failed" }), 200],
      [makaPayBody({ event: "payment.expired", status: "expired" }), 200],
      [makaPayBody({ transactionHash: null }), 501],
    ] as const) {
      expect((await call("makapay", body, makaPaySigned(body))).status).toBe(status);
    }
    expect(databaseTouched()).toBe(false);
  });

  it("refuses a body over the limit before reading it as a notification", async () => {
    const body = "x".repeat(260_000);
    expect((await call("makapay", body, makaPaySigned(body))).status).toBe(413);
    expect(databaseTouched()).toBe(false);
  });
});

describe("PayPal: only what PayPal itself confirms reaches the ledger", () => {
  beforeEach(() => setEnv(PAYPAL_ENV));

  it("refuses an event PayPal does not confirm, and captures and settles nothing", async () => {
    const paypal = fakePayPal("FAILURE");
    for (const body of [approvedEvent, completedEvent])
      expect((await call("paypal", body, paypalHeaders)).status).toBe(401);
    expect(paypal.captures()).toBe(0);
    expect(databaseTouched()).toBe(false);
  });

  it("refuses an event with missing transmission headers or a certificate outside PayPal, without asking PayPal", async () => {
    const paypal = fakePayPal("SUCCESS");
    const { "paypal-transmission-sig": _omitted, ...missing } = paypalHeaders;
    for (const headers of [
      {},
      missing,
      { ...paypalHeaders, "paypal-cert-url": "https://evil.test/cert.pem" },
      { ...paypalHeaders, "paypal-cert-url": "https://paypal.com.evil.test/cert.pem" },
    ]) {
      expect((await call("paypal", completedEvent, headers)).status).toBe(401);
    }
    expect(paypal.calls).toEqual([]);
    expect(databaseTouched()).toBe(false);
  });

  it("asks for a retry, and settles nothing, while PayPal cannot confirm", async () => {
    fakePayPal("down");
    expect((await call("paypal", completedEvent, paypalHeaders)).status).toBe(503);
    expect(databaseTouched()).toBe(false);
  });

  it("settles a verified capture notification through the stored order", async () => {
    fakePayPal("SUCCESS");
    const withOrder = JSON.stringify({
      ...JSON.parse(completedEvent),
      resource: {
        ...JSON.parse(completedEvent).resource,
        supplementary_data: { related_ids: { order_id: "PAYPAL-ORDER-123" } },
      },
    });
    const response = await call("paypal", withOrder, paypalHeaders);
    expect(response.status).toBe(200);
    expect(db.applyMembershipPayment.mock.calls[0]![2]).toMatchObject({
      orderRef: REF,
      paymentId: "CAPTURE-1",
      amountMinor: 24_900,
      currency: "USD",
    });
  });

  it("captures an approved order itself when the approval is verified, once, without the buyer's return", async () => {
    const paypal = fakePayPal("SUCCESS");
    const response = await call("paypal", approvedEvent, paypalHeaders);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "applied", duplicate: false });
    expect(paypal.captures()).toBe(1);
    expect(db.applyMembershipPayment).toHaveBeenCalledTimes(1);
  });

  it("does not capture an approval of an order that is closed, expired or unknown", async () => {
    const paypal = fakePayPal("SUCCESS");
    db.membershipOrderForPayPalCapture.mockResolvedValue({
      tenantId: "t1",
      subscriptionId: "s1",
      orderRef: REF,
      planCode: "starter",
      amountMinor: 24_900,
      currency: "USD",
      status: "cancelled",
      expiresAt: "2999-01-01T00:00:00.000Z",
    });
    expect(await (await call("paypal", approvedEvent, paypalHeaders)).json()).toEqual({
      status: "closed",
      duplicate: false,
    });
    db.membershipOrderForPayPalCapture.mockResolvedValue(null);
    expect((await call("paypal", approvedEvent, paypalHeaders)).status).toBe(503);
    expect(paypal.captures()).toBe(0);
    expect(db.applyMembershipPayment).not.toHaveBeenCalled();
  });

  it("leaves reversals and disputes unacknowledged, so PayPal keeps them for a person, and ignores what is not money", async () => {
    fakePayPal("SUCCESS");
    for (const event_type of [
      "PAYMENT.CAPTURE.REVERSED",
      "CUSTOMER.DISPUTE.CREATED",
      "PAYMENT.SALE.COMPLETED",
    ]) {
      expect(
        (
          await call(
            "paypal",
            JSON.stringify({ id: "WH-OTHER-1", event_type, resource: { id: "X-12345" } }),
            paypalHeaders,
          )
        ).status,
        event_type,
      ).toBe(501);
    }
    expect(
      (
        await call(
          "paypal",
          JSON.stringify({ id: "WH-OTHER-2", event_type: "BILLING.PLAN.CREATED", resource: {} }),
          paypalHeaders,
        )
      ).status,
    ).toBe(200);
    expect(databaseTouched()).toBe(false);
  });

  it("records a refund against its capture and a capture that does not say it is completed is not money", async () => {
    fakePayPal("SUCCESS");
    const refund = JSON.stringify({
      id: "WH-REFUND-1",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: {
        id: "REFUND-1",
        amount: { currency_code: "USD", value: "249.00" },
        create_time: "2026-12-05T12:00:00Z",
        links: [
          { rel: "up", href: "https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE-1" },
        ],
      },
    });
    db.recordMembershipAdjustment.mockResolvedValue(
      applied({ disposition: "recorded", kind: "refund" }),
    );
    expect((await call("paypal", refund, paypalHeaders)).status).toBe(200);
    expect(db.recordMembershipAdjustment.mock.calls[0]![2]).toMatchObject({
      paymentId: "CAPTURE-1",
      kind: "refund",
      amountMinor: 24_900,
    });
    for (const status of [undefined, "PENDING", "DECLINED"]) {
      const body = JSON.parse(completedEvent);
      body.resource.status = status;
      expect(
        (await call("paypal", JSON.stringify(body), paypalHeaders)).status,
        String(status),
      ).toBe(501);
    }
    expect(db.applyMembershipPayment).not.toHaveBeenCalled();
  });
});
