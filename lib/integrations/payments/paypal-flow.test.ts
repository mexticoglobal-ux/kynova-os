/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures: a missing record must fail the test loudly */
// The PayPal order, its capture and the server wiring around them (ADR-0041, ADR-0044). A fake PayPal that keeps orders in memory and counts every call, a fake database and fake keys:
// no network, no credentials, no Supabase. What the database decides is proven in supabase/tests/membership_payments.sql.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LedgerAnswer } from "@/lib/contracts/membership-payments";

const db = vi.hoisted(() => ({
  applyMembershipPayment: vi.fn(),
  membershipOrderForPayPalCapture: vi.fn(),
  recordMembershipAdjustment: vi.fn(),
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

import {
  capturePayPalOrder,
  createPayPalOrder,
  type Fetcher,
  type PayPalMerchantConfig,
} from "./paypal-adapter";
import { capturePayPalMembershipOrderFromEnv, membershipWebhookDepsFromEnv } from "./server";

const REF = "kv_abcdefghijklmnopqrstuvwx";
const ORDER = "PAYPAL-ORDER-123";
const SANDBOX: PayPalMerchantConfig = {
  clientId: "fake-id",
  clientSecret: "fake-secret",
  environment: "sandbox",
};
const LIVE: PayPalMerchantConfig = { ...SANDBOX, environment: "live" };
const STORED = {
  tenantId: "t1",
  subscriptionId: "s1",
  orderRef: REF,
  planCode: "starter",
  amountMinor: 24_900,
  currency: "USD",
  status: "open" as const,
  expiresAt: "2999-01-01T00:00:00.000Z",
};
const ENV = {
  KYNOVA_MEMBERSHIP_PROVIDERS: "paypal",
  PAYPAL_CLIENT_ID: "fake-id",
  PAYPAL_CLIENT_SECRET: "fake-secret",
  PAYPAL_WEBHOOK_ID: "fake-webhook",
  PAYPAL_ENVIRONMENT: "sandbox",
  KYNOVA_PUBLIC_BASE_URL: "https://kynova.example",
};

type Capture = {
  id: string;
  status: string;
  amount: { currency_code: string; value: string };
  create_time: string;
  seller_receivable_breakdown?: unknown;
};
type FakeOrder = {
  id: string;
  status: string;
  intent: string;
  purchase_units: {
    custom_id?: string;
    amount: { currency_code: string; value: string };
    payments?: { captures: Capture[] };
  }[];
};
const capture = (over: Partial<Capture> = {}): Capture => ({
  id: "CAPTURE-1",
  status: "COMPLETED",
  amount: { currency_code: "USD", value: "249.00" },
  create_time: "2026-12-04T12:00:00Z",
  seller_receivable_breakdown: { paypal_fee: { currency_code: "USD", value: "11.00" } },
  ...over,
});
const order = (
  over: Partial<FakeOrder> = {},
  unit: Partial<FakeOrder["purchase_units"][0]> = {},
): FakeOrder => ({
  id: ORDER,
  status: "APPROVED",
  intent: "CAPTURE",
  purchase_units: [{ custom_id: REF, amount: { currency_code: "USD", value: "249.00" }, ...unit }],
  ...over,
});

/** PayPal in memory: reads, and captures what is APPROVED once. Every call is counted. */
function fakePayPal(
  initial: FakeOrder,
  options: { captureStatus?: number; captureResult?: Capture; tokenFails?: boolean } = {},
) {
  let current = initial;
  const calls: string[] = [];
  const fetcher: Fetcher = async (url, init) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${new URL(url).pathname}`);
    if (url.endsWith("/v1/oauth2/token"))
      return options.tokenFails
        ? new Response("{}", { status: 401 })
        : Response.json({ access_token: "fake-token" });
    if (method === "POST" && url.endsWith(`/v2/checkout/orders/${ORDER}/capture`)) {
      if (options.captureStatus && options.captureStatus >= 400)
        return Response.json({ name: "UNPROCESSABLE_ENTITY" }, { status: options.captureStatus });
      current = {
        ...current,
        status: "COMPLETED",
        purchase_units: [
          {
            ...current.purchase_units[0]!,
            payments: { captures: [options.captureResult ?? capture()] },
          },
        ],
      };
      return Response.json(current);
    }
    if (method === "GET" && url.endsWith(`/v2/checkout/orders/${ORDER}`))
      return Response.json(current);
    return Response.json({}, { status: 404 });
  };
  return {
    fetcher,
    calls,
    captures: () =>
      calls.filter((item) => item.startsWith("POST") && item.endsWith("/capture")).length,
  };
}
const answer = (over: Partial<LedgerAnswer> = {}): LedgerAnswer => ({
  duplicate: false,
  disposition: "applied",
  reason: null,
  tenantId: "t1",
  paymentId: "CAPTURE-1",
  kind: "payment",
  grossMinor: 24_900,
  currency: "USD",
  occurredAt: "2026-12-04T12:00:00.000Z",
  periodStartsAt: "2026-12-04T12:00:00.000Z",
  planCode: "starter",
  fullyReversed: false,
  ...over,
});
const expected = { amountMinor: 24_900, currency: "USD" };

beforeEach(() => {
  for (const fn of Object.values(db)) fn.mockReset();
  db.membershipOrderForPayPalCapture.mockResolvedValue(STORED);
  db.applyMembershipPayment.mockResolvedValue(answer());
  vi.unstubAllGlobals();
});

describe("creating a PayPal order", () => {
  const input = {
    orderRef: REF,
    amount: "249.00",
    description: "Membresía KYNOVA starter",
    returnUrl: "https://kynova.example/billing/paypal/return",
    cancelUrl: "https://kynova.example/billing/paypal/cancel",
  };
  const created =
    (host = "www.sandbox.paypal.com") =>
    async (url: string) =>
      url.endsWith("/oauth2/token")
        ? Response.json({ access_token: "t" })
        : Response.json({
            id: ORDER,
            links: [{ rel: "approve", href: `https://${host}/checkoutnow?token=${ORDER}` }],
          });

  it("sends the server's amount, our order reference and an idempotency key, and no client value", async () => {
    const fetcher = vi.fn<Fetcher>(created());
    expect(await createPayPalOrder(SANDBOX, input, fetcher)).toEqual({
      ok: true,
      orderId: ORDER,
      url: `https://www.sandbox.paypal.com/checkoutnow?token=${ORDER}`,
    });
    const [url, init] = fetcher.mock.calls[1]!;
    expect(url).toBe("https://api-m.sandbox.paypal.com/v2/checkout/orders");
    expect((init.headers as Record<string, string>)["PayPal-Request-Id"]).toBe(REF);
    expect(JSON.parse(String(init.body))).toMatchObject({
      intent: "CAPTURE",
      purchase_units: [
        { custom_id: REF, invoice_id: REF, amount: { currency_code: "USD", value: "249.00" } },
      ],
      application_context: { return_url: input.returnUrl, cancel_url: input.cancelUrl },
    });
  });

  it("accepts only an approval page of the environment it was created in", async () => {
    expect((await createPayPalOrder(SANDBOX, input, created("www.paypal.com"))).ok).toBe(false);
    expect((await createPayPalOrder(LIVE, input, created("www.sandbox.paypal.com"))).ok).toBe(
      false,
    );
    expect((await createPayPalOrder(LIVE, input, created("www.paypal.com"))).ok).toBe(true);
    for (const host of ["paypal.com.evil.test", "evil.test", "www.paypal.com.evil.test"])
      expect((await createPayPalOrder(SANDBOX, input, created(host))).ok).toBe(false);
  });

  it("answers with a code, never with the provider's words, when PayPal fails", async () => {
    expect(
      await createPayPalOrder(SANDBOX, input, async () => new Response("{}", { status: 401 })),
    ).toEqual({ ok: false, error: "provider_unavailable" });
    expect(
      await createPayPalOrder(SANDBOX, input, async (url) =>
        url.endsWith("/oauth2/token")
          ? Response.json({ access_token: "t" })
          : Response.json({ message: "secreto" }, { status: 500 }),
      ),
    ).toEqual({ ok: false, error: "provider_unavailable" });
    expect(
      await createPayPalOrder(SANDBOX, input, async () => {
        throw new Error("offline");
      }),
    ).toEqual({ ok: false, error: "provider_unavailable" });
  });
});

describe("capturing a PayPal order", () => {
  it("captures an approved order once and reads the verified facts", async () => {
    const paypal = fakePayPal(order());
    const result = await capturePayPalOrder(
      SANDBOX,
      { orderId: ORDER, orderRef: REF, expected },
      paypal.fetcher,
    );
    expect(result).toMatchObject({
      ok: true,
      notice: {
        type: "payment",
        externalEventId: "capture-CAPTURE-1",
        paymentId: "CAPTURE-1",
        orderRef: REF,
        amountMinor: 24_900,
        currency: "USD",
        feeMinor: 1_100,
      },
    });
    expect(paypal.captures()).toBe(1);
  });

  it("reads a completed order again without capturing, with the same payment id and hash", async () => {
    const paypal = fakePayPal(order());
    const first = await capturePayPalOrder(
      SANDBOX,
      { orderId: ORDER, orderRef: REF, expected },
      paypal.fetcher,
    );
    const again = await capturePayPalOrder(
      SANDBOX,
      { orderId: ORDER, orderRef: REF, expected },
      paypal.fetcher,
    );
    expect(paypal.captures()).toBe(1);
    expect(again).toEqual(first);
  });

  it.each([
    ["an order that is not ours", order({}, { custom_id: "kv_otra-orden-distinta-0000000" })],
    ["an order without our reference", order({}, { custom_id: undefined })],
    ["an order of another amount", order({}, { amount: { currency_code: "USD", value: "1.00" } })],
    [
      "an order of another currency",
      order({}, { amount: { currency_code: "EUR", value: "249.00" } }),
    ],
    ["an order that is not a capture", order({ intent: "AUTHORIZE" })],
    [
      "an order with two purchase units",
      order({
        purchase_units: [
          { custom_id: REF, amount: { currency_code: "USD", value: "249.00" } },
          { custom_id: REF, amount: { currency_code: "USD", value: "249.00" } },
        ],
      }),
    ],
  ])("captures nothing of %s", async (_name, wrong) => {
    const paypal = fakePayPal(wrong);
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: ORDER, orderRef: REF, expected },
        paypal.fetcher,
      ),
    ).toEqual({ ok: false, error: "order_mismatch" });
    expect(paypal.captures()).toBe(0);
  });

  it("captures nothing of an order that is not approved, and says so", async () => {
    const paypal = fakePayPal(order({ status: "CREATED" }));
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: ORDER, orderRef: REF, expected },
        paypal.fetcher,
      ),
    ).toEqual({ ok: false, error: "not_approved" });
    expect(paypal.captures()).toBe(0);
  });

  it("is not paid while PayPal holds the capture: no notice, and the order may be read again later", async () => {
    const paypal = fakePayPal(order(), { captureResult: capture({ status: "PENDING" }) });
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: ORDER, orderRef: REF, expected },
        paypal.fetcher,
      ),
    ).toEqual({ ok: false, error: "not_approved" });
  });

  it("fails closed when PayPal refuses, cannot be reached or the order id is not a PayPal id", async () => {
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: ORDER, orderRef: REF, expected },
        fakePayPal(order(), { captureStatus: 422 }).fetcher,
      ),
    ).toEqual({ ok: false, error: "provider_unavailable" });
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: ORDER, orderRef: REF, expected },
        fakePayPal(order(), { tokenFails: true }).fetcher,
      ),
    ).toEqual({ ok: false, error: "provider_unavailable" });
    const untouched = fakePayPal(order());
    expect(
      await capturePayPalOrder(
        SANDBOX,
        { orderId: "../../etc", orderRef: REF, expected },
        untouched.fetcher,
      ),
    ).toEqual({ ok: false, error: "order_mismatch" });
    expect(untouched.calls).toEqual([]);
  });
});

describe("the capture the buyer's return triggers", () => {
  it("never captures an order whose amount is not the one stored, and records nothing as paid", async () => {
    const paypal = fakePayPal(order({}, { amount: { currency_code: "USD", value: "1.00" } }));
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      paypal.fetcher(String(url), init ?? {}),
    );
    expect(await capturePayPalMembershipOrderFromEnv(ENV, ORDER, STORED)).toEqual({
      ok: false,
      error: "order_mismatch",
    });
    expect(paypal.captures()).toBe(0);
    expect(db.applyMembershipPayment).not.toHaveBeenCalled();
  });

  it("hands what PayPal captured to the ledger even when it differs, so the difference is RECORDED and not lost", async () => {
    const paypal = fakePayPal(order(), {
      captureResult: capture({ amount: { currency_code: "USD", value: "100.00" } }),
    });
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      paypal.fetcher(String(url), init ?? {}),
    );
    db.applyMembershipPayment.mockResolvedValue(
      answer({
        disposition: "mismatch",
        reason: "amount_or_currency_does_not_match_order",
        grossMinor: 10_000,
      }),
    );
    const result = await capturePayPalMembershipOrderFromEnv(ENV, ORDER, STORED);
    expect(result).toMatchObject({ ok: true, answer: { disposition: "mismatch" } });
    expect(db.applyMembershipPayment).toHaveBeenCalledWith(
      expect.anything(),
      "paypal",
      expect.objectContaining({ amountMinor: 10_000, orderRef: REF }),
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
  });

  it("stays off without its configuration and contacts nobody", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    expect(await capturePayPalMembershipOrderFromEnv({}, ORDER, STORED)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(
      await capturePayPalMembershipOrderFromEnv(
        { ...ENV, KYNOVA_MEMBERSHIP_PROVIDERS: "" },
        ORDER,
        STORED,
      ),
    ).toEqual({ ok: false, error: "not_configured" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("the capture a verified approval webhook triggers", () => {
  const deps = () => membershipWebhookDepsFromEnv(ENV);

  it("captures and settles an open, unexpired order", async () => {
    const paypal = fakePayPal(order());
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      paypal.fetcher(String(url), init ?? {}),
    );
    expect(await deps().captureApprovedPayPalOrder!(ORDER)).toMatchObject({
      disposition: "applied",
    });
    expect(paypal.captures()).toBe(1);
    expect(db.applyMembershipPayment).toHaveBeenCalledTimes(1);
  });

  it("closes an expired or cancelled order without a call to PayPal, and reads a paid one again without capturing", async () => {
    const paypal = fakePayPal(
      order({
        status: "COMPLETED",
        purchase_units: [
          {
            custom_id: REF,
            amount: { currency_code: "USD", value: "249.00" },
            payments: { captures: [capture()] },
          },
        ],
      }),
    );
    const fetchSpy = vi.fn((url: string, init: RequestInit) =>
      paypal.fetcher(String(url), init ?? {}),
    );
    vi.stubGlobal("fetch", fetchSpy);
    for (const closed of [
      { ...STORED, status: "cancelled" as const },
      { ...STORED, expiresAt: "2000-01-01T00:00:00.000Z" },
    ]) {
      db.membershipOrderForPayPalCapture.mockResolvedValue(closed);
      expect(await deps().captureApprovedPayPalOrder!(ORDER)).toEqual({ disposition: "closed" });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    db.membershipOrderForPayPalCapture.mockResolvedValue({ ...STORED, status: "paid" });
    db.applyMembershipPayment.mockResolvedValue(answer({ duplicate: true }));
    expect(await deps().captureApprovedPayPalOrder!(ORDER)).toMatchObject({ duplicate: true });
    expect(paypal.captures()).toBe(0);
  });

  it("refuses an approval of an order KYNOVA does not know, and one whose amount is not the stored one, before capturing", async () => {
    const paypal = fakePayPal(order({}, { amount: { currency_code: "USD", value: "1.00" } }));
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      paypal.fetcher(String(url), init ?? {}),
    );
    await expect(deps().captureApprovedPayPalOrder!(ORDER)).rejects.toThrow();
    expect(paypal.captures()).toBe(0);
    db.membershipOrderForPayPalCapture.mockResolvedValue(null);
    await expect(deps().captureApprovedPayPalOrder!("PAYPAL-OTHER-1")).rejects.toThrow();
    expect(db.applyMembershipPayment).not.toHaveBeenCalled();
  });

  it("takes the company, plan and price from the stored order, never from the event", async () => {
    const notice = {
      type: "payment" as const,
      externalEventId: "WH-1",
      paymentId: "CAPTURE-1",
      orderRef: null,
      providerOrderId: ORDER,
      amountMinor: 24_900,
      currency: "USD",
      asset: null,
      feeMinor: null,
      confirmedAt: "2026-12-04T12:00:00.000Z",
    };
    await deps().ledger.applyPayment("paypal", notice, "h");
    expect(db.applyMembershipPayment).toHaveBeenLastCalledWith(
      expect.anything(),
      "paypal",
      expect.objectContaining({ orderRef: REF }),
      "h",
    );
    // an event whose own reference points to another order is not applied
    await expect(
      deps().ledger.applyPayment(
        "paypal",
        { ...notice, orderRef: "kv_otra-orden-distinta-0000000" },
        "h",
      ),
    ).rejects.toThrow();
    db.membershipOrderForPayPalCapture.mockResolvedValue(null);
    await expect(deps().ledger.applyPayment("paypal", notice, "h")).rejects.toThrow();
    await expect(
      deps().ledger.applyPayment(
        "paypal",
        { ...notice, providerOrderId: undefined, orderRef: null },
        "h",
      ),
    ).rejects.toThrow();
    expect(db.applyMembershipPayment).toHaveBeenCalledTimes(1);
  });
});
