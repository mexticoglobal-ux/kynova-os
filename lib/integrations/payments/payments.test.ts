/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures: a missing record must fail the test loudly */
// Membership collections (ADR-0041). Fake keys and fake providers only: no network, no database. The database rules are proven in supabase/tests/membership_payments.sql.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  fromMinor,
  parseLedgerAnswer,
  toMinor,
  type LedgerAnswer,
} from "@/lib/contracts/membership-payments";
import {
  applyPartnerEvents,
  newPartnerState,
  reducePartners,
  type PartnerEvent,
  type PartnerState,
} from "@/lib/contracts/platform/partners";
import { createMembershipCheckout, membershipPrice, type CheckoutDeps } from "./checkout";
import { partnerEventsForMembership } from "./partners-bridge";
import { normalizePayPalEvent, payPalAdapter, type Fetcher } from "./paypal-adapter";
import { PROVIDER_STATES } from "./providers";
import {
  canCaptureApprovedPayPalOrder,
  membershipAdapterFromEnv,
  membershipCheckoutDepsFromEnv,
} from "./server";
import {
  handleMembershipWebhook,
  MAX_WEBHOOK_BYTES,
  type MembershipLedger,
} from "./webhook-handler";

const KEY = "fake-signing-key";
const MERCHANT = "0x742d35Cc6634C0532925a3b844Bc9e7595f8fE00";
const TOKEN = "0xc2132D05D31c914a87C6611C10748AEb04B58e8F";
const makaPayVars = {
  KYNOVA_MEMBERSHIP_PROVIDERS: "makapay",
  MAKAPAY_API_KEY: "fake-api-key",
  MAKAPAY_WEBHOOK_SIGNING_KEY: KEY,
  MAKAPAY_MERCHANT_ADDRESS: MERCHANT,
  MAKAPAY_CHAIN_ID: "137",
  MAKAPAY_TOKEN_ADDRESS: TOKEN,
};

const answer = (over: Partial<LedgerAnswer> = {}): LedgerAnswer => ({
  duplicate: false,
  disposition: "applied",
  reason: null,
  tenantId: "tenant-client",
  paymentId: "pay_1",
  kind: "payment",
  grossMinor: 24_900,
  currency: "USD",
  occurredAt: "2026-11-01T12:00:00.000Z",
  periodStartsAt: "2026-11-01T12:00:00.000Z",
  planCode: "starter",
  fullyReversed: false,
  ...over,
});
const fakeLedger = (result: LedgerAnswer = answer()) => {
  const applyPayment = vi.fn<MembershipLedger["applyPayment"]>(async () => result);
  const recordAdjustment = vi.fn<MembershipLedger["recordAdjustment"]>(async () => result);
  return { applyPayment, recordAdjustment };
};
const post = (body: string, headers: Record<string, string> = {}) =>
  new Request("https://app.test/api/v1/billing/webhooks/x", { method: "POST", body, headers });

const completed = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: "payment.completed",
    paymentId: "mp_1",
    orderId: "kv_abcdefghijklmnopqrstuvwx",
    merchant: MERCHANT,
    amount: "249.00",
    token: TOKEN,
    chainId: 137,
    status: "completed",
    transactionHash: `0x${"a".repeat(64)}`,
    timestamp: Date.parse("2026-11-01T12:00:00Z"),
    ...over,
  });
const signed = (body: string, key = KEY) =>
  post(body, {
    "x-signature": createHash("sha256")
      .update(body + key)
      .digest("hex"),
  });
const makaPayDeps = (ledger: MembershipLedger, vars: Record<string, string> = makaPayVars) => ({
  adapterFor: (provider: Parameters<typeof membershipAdapterFromEnv>[1]) =>
    membershipAdapterFromEnv(vars, provider),
  ledger,
});

describe("money", () => {
  it("reads decimal amounts exactly and refuses what it cannot represent", () => {
    expect(toMinor("249.00", "USD")).toBe(24_900);
    expect(toMinor("0.1", "USD")).toBe(10);
    expect(toMinor("1500", "CRC")).toBe(150_000);
    for (const [value, currency] of [
      ["249.001", "USD"],
      ["-1", "USD"],
      ["2.49e2", "USD"],
      [249, "USD"],
      ["10", "JPY"],
    ])
      expect(toMinor(value, currency)).toBeNull();
    expect(fromMinor(24_900)).toBe("249.00");
    expect(fromMinor(5)).toBe("0.05");
  });
  it("accepts only answers the database can give", () => {
    expect(
      parseLedgerAnswer({
        duplicate: false,
        disposition: "applied",
        grossMinor: 24_900,
        kind: "payment",
      }),
    ).toMatchObject({ disposition: "applied", grossMinor: 24_900, tenantId: null });
    expect(parseLedgerAnswer({ duplicate: false, disposition: "paid" })).toBeNull();
    expect(
      parseLedgerAnswer({ duplicate: false, disposition: "applied", grossMinor: -1 }),
    ).toBeNull();
  });
});

describe("the webhook door with MakaPay", () => {
  it("applies a correctly signed completed payment once the origin is verified, and answers without figures or ids", async () => {
    const ledger = fakeLedger();
    const body = completed();
    const response = await handleMembershipWebhook("makapay", signed(body), makaPayDeps(ledger));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "applied", duplicate: false });
    expect(ledger.applyPayment).toHaveBeenCalledWith(
      "makapay",
      expect.objectContaining({
        externalEventId: "mp_1:payment.completed",
        orderRef: "kv_abcdefghijklmnopqrstuvwx",
        amountMinor: null,
        feeMinor: null,
        asset: { token: TOKEN, chainId: "137", merchant: MERCHANT, amount: "249.00" },
      }),
      expect.stringMatching(/^[0-9a-f]{64}$/),
    );
  });
  it("never reaches the ledger on a wrong signature, a tampered body or a missing header", async () => {
    const ledger = fakeLedger();
    const tampered = post(completed({ amount: "1.00" }), {
      "x-signature": createHash("sha256")
        .update(completed() + KEY)
        .digest("hex"),
    });
    for (const request of [signed(completed(), "other-key"), tampered, post(completed())])
      expect((await handleMembershipWebhook("makapay", request, makaPayDeps(ledger))).status).toBe(
        401,
      );
    expect(ledger.applyPayment).not.toHaveBeenCalled();
  });
  it("stays off unless it is BOTH activated and fully configured; Tilopay and dLocal cannot be switched on", async () => {
    const ledger = fakeLedger();
    const cases: [string, Record<string, string>][] = [
      ["makapay", { ...makaPayVars, KYNOVA_MEMBERSHIP_PROVIDERS: "" }],
      ["makapay", { ...makaPayVars, MAKAPAY_TOKEN_ADDRESS: "" }],
      ["paypal", { KYNOVA_MEMBERSHIP_PROVIDERS: "paypal" }],
      ["tilopay", { KYNOVA_MEMBERSHIP_PROVIDERS: "tilopay" }],
      ["dlocal", { KYNOVA_MEMBERSHIP_PROVIDERS: "dlocal" }],
    ];
    for (const [provider, vars] of cases)
      expect(
        (await handleMembershipWebhook(provider, signed(completed()), makaPayDeps(ledger, vars)))
          .status,
      ).toBe(503);
    expect(
      (await handleMembershipWebhook("stripe", signed(completed()), makaPayDeps(ledger))).status,
    ).toBe(404);
    expect(ledger.applyPayment).not.toHaveBeenCalled();
  });
  it("ignores failed attempts, leaves unreadable money events unacknowledged and refuses oversized bodies", async () => {
    const ledger = fakeLedger();
    expect(
      (
        await handleMembershipWebhook(
          "makapay",
          signed(completed({ event: "payment.failed", status: "failed" })),
          makaPayDeps(ledger),
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await handleMembershipWebhook(
          "makapay",
          signed(completed({ transactionHash: null })),
          makaPayDeps(ledger),
        )
      ).status,
    ).toBe(501);
    expect(
      (
        await handleMembershipWebhook(
          "makapay",
          signed("x".repeat(MAX_WEBHOOK_BYTES + 1)),
          makaPayDeps(ledger),
        )
      ).status,
    ).toBe(413);
    expect(ledger.applyPayment).not.toHaveBeenCalled();
  });
  it("turns ledger outcomes into retry or no-retry answers", async () => {
    const status = async (ledger: MembershipLedger) =>
      (await handleMembershipWebhook("makapay", signed(completed()), makaPayDeps(ledger))).status;
    expect(await status(fakeLedger(answer({ disposition: "unknown_order" })))).toBe(404);
    expect(await status(fakeLedger(answer({ disposition: "unknown_payment" })))).toBe(503);
    expect(await status(fakeLedger(answer({ disposition: "conflict" })))).toBe(409);
    expect(await status(fakeLedger(answer({ disposition: "mismatch" })))).toBe(200);
    expect(
      await status({
        ...fakeLedger(),
        applyPayment: async () => {
          throw new Error("database detail");
        },
      }),
    ).toBe(503);
  });
  it("captures an approved PayPal order only after webhook verification, without relying on the buyer's return page", async () => {
    const captureApprovedPayPalOrder = vi.fn(async () => answer());
    const deps = {
      adapterFor: async () => ({
        provider: "paypal" as const,
        verify: async () => ({
          ok: true as const,
          notice: { type: "paypal_order_approved" as const, providerOrderId: "PAYPAL-ORDER-123" },
        }),
      }),
      ledger: fakeLedger(),
      captureApprovedPayPalOrder,
    };
    const response = await handleMembershipWebhook("paypal", post("{}"), deps);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "applied", duplicate: false });
    expect(captureApprovedPayPalOrder).toHaveBeenCalledWith("PAYPAL-ORDER-123");
  });
});

const capture = {
  id: "WH-11111-22222",
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  resource: {
    id: "CAPTURE123",
    status: "COMPLETED",
    custom_id: "kv_abcdefghijklmnopqrstuvwx",
    amount: { currency_code: "USD", value: "249.00" },
    seller_receivable_breakdown: { paypal_fee: { currency_code: "USD", value: "11.00" } },
    create_time: "2026-11-01T12:00:00Z",
  },
};
const payPalHeaders = {
  "paypal-auth-algo": "SHA256withRSA",
  "paypal-cert-url": "https://api.sandbox.paypal.com/cert",
  "paypal-transmission-id": "t-1",
  "paypal-transmission-sig": "sig",
  "paypal-transmission-time": "2026-11-01T12:00:01Z",
};
const payPalFake = (verification: string) =>
  vi.fn<Fetcher>(async (url) =>
    url.endsWith("/v1/oauth2/token")
      ? Response.json({ access_token: "fake-token" })
      : Response.json({ verification_status: verification }),
  );
const payPal = (fetcher: Fetcher) =>
  payPalAdapter(
    {
      clientId: "fake-id",
      clientSecret: "fake-secret",
      webhookId: "fake-webhook",
      environment: "sandbox",
    },
    fetcher,
  );

describe("the PayPal adapter", () => {
  it("never captures an expired or cancelled local order; paid orders stay idempotently readable", () => {
    const now = Date.parse("2026-12-04T12:00:00.000Z");
    expect(
      canCaptureApprovedPayPalOrder({ status: "open", expiresAt: "2026-12-04T11:59:59.000Z" }, now),
    ).toBe(false);
    expect(canCaptureApprovedPayPalOrder({ status: "open", expiresAt: "invalid" }, now)).toBe(
      false,
    );
    expect(
      canCaptureApprovedPayPalOrder(
        { status: "cancelled", expiresAt: "2026-12-04T13:00:00.000Z" },
        now,
      ),
    ).toBe(false);
    expect(
      canCaptureApprovedPayPalOrder({ status: "paid", expiresAt: "2026-12-04T11:59:59.000Z" }, now),
    ).toBe(true);
    expect(
      canCaptureApprovedPayPalOrder({ status: "open", expiresAt: "2026-12-04T12:00:01.000Z" }, now),
    ).toBe(true);
  });
  it("asks PayPal to verify the event exactly as it arrived and reads the capture", async () => {
    const fetcher = payPalFake("SUCCESS");
    const raw = JSON.stringify(capture, null, 2);
    const result = await payPal(fetcher).verify(raw, new Headers(payPalHeaders));
    expect(result).toEqual({
      ok: true,
      notice: {
        type: "payment",
        externalEventId: "WH-11111-22222",
        paymentId: "CAPTURE123",
        orderRef: "kv_abcdefghijklmnopqrstuvwx",
        amountMinor: 24_900,
        currency: "USD",
        asset: null,
        feeMinor: 1_100,
        confirmedAt: "2026-11-01T12:00:00.000Z",
      },
    });
    expect(fetcher.mock.calls[1]![0]).toBe(
      "https://api-m.sandbox.paypal.com/v1/notifications/verify-webhook-signature",
    );
    expect(String(fetcher.mock.calls[1]![1].body)).toContain(`"webhook_event":${raw}}`);
    expect(JSON.parse(String(fetcher.mock.calls[1]![1].body))).toMatchObject({
      webhook_id: "fake-webhook",
      transmission_id: "t-1",
    });
  });
  it("refuses what PayPal does not confirm, a foreign certificate URL and an unreachable verifier", async () => {
    const raw = JSON.stringify(capture);
    expect(await payPal(payPalFake("FAILURE")).verify(raw, new Headers(payPalHeaders))).toEqual({
      ok: false,
      error: "invalid_signature",
    });
    const fetcher = payPalFake("SUCCESS");
    for (const certUrl of ["https://paypal.com.evil.test/cert", "http://api.paypal.com/cert"])
      expect(
        await payPal(fetcher).verify(
          raw,
          new Headers({ ...payPalHeaders, "paypal-cert-url": certUrl }),
        ),
      ).toEqual({ ok: false, error: "invalid_signature" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      await payPal(async () => {
        throw new Error("offline");
      }).verify(raw, new Headers(payPalHeaders)),
    ).toEqual({ ok: false, error: "verification_unavailable" });
  });
  it("links a refund to its capture and leaves disputes, reversals and subscription sales unread", () => {
    const refund = {
      id: "WH-33333-44444",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: {
        id: "REFUND123",
        amount: { currency_code: "USD", value: "249.00" },
        create_time: "2026-11-03T12:00:00Z",
        links: [
          { rel: "up", href: "https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE123" },
        ],
      },
    };
    expect(normalizePayPalEvent(refund)).toMatchObject({
      type: "adjustment",
      kind: "refund",
      paymentId: "CAPTURE123",
      amountMinor: 24_900,
    });
    for (const type of [
      "PAYMENT.SALE.COMPLETED",
      "PAYMENT.CAPTURE.REVERSED",
      "CUSTOMER.DISPUTE.CREATED",
    ])
      expect(normalizePayPalEvent({ ...capture, event_type: type })?.type).toBe("unsupported");
    expect(normalizePayPalEvent({ ...capture, event_type: "CHECKOUT.ORDER.APPROVED" })?.type).toBe(
      "paypal_order_approved",
    );
    expect(
      normalizePayPalEvent({ ...capture, resource: { ...capture.resource, custom_id: undefined } })
        ?.type,
    ).toBe("unsupported");
  });

  it("correlates PayPal's documented capture webhook by related order id when custom_id is absent", () => {
    const event = {
      ...capture,
      resource: {
        id: "CAPTURE123",
        status: "COMPLETED",
        amount: { currency_code: "USD", value: "249.00" },
        create_time: "2026-11-01T12:00:00Z",
        supplementary_data: { related_ids: { order_id: "PAYPAL-ORDER-123" } },
      },
    };
    expect(normalizePayPalEvent(event)).toMatchObject({
      type: "payment",
      orderRef: null,
      providerOrderId: "PAYPAL-ORDER-123",
      paymentId: "CAPTURE123",
      amountMinor: 24_900,
      currency: "USD",
    });
  });
});

describe("checkout", () => {
  const deps = (log: string[] = []) => {
    const value: CheckoutDeps = {
      makaPayAsset: () => ({ token: TOKEN, chainId: "137", merchant: MERCHANT }),
      storeOrder: vi.fn(async () => {
        log.push("store");
      }),
      createMakaPayLink: vi.fn(async () => {
        log.push("provider");
        return { ok: true as const, url: "https://app.makapay.io/pay/abc" };
      }),
      paypalReady: () => false,
      createPayPalOrder: vi.fn(async () => ({
        ok: true as const,
        orderId: "PAYPAL-ORDER-123",
        url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-123",
      })),
      linkPayPalOrder: vi.fn(async () => {}),
      now: () => new Date("2026-11-01T12:00:00Z"),
    };
    return value;
  };
  const input = {
    tenantId: "t",
    subscriptionId: "s",
    planCode: "starter",
    provider: "makapay" as const,
  };

  it("keeps the current catalog prices and never sells a custom or unknown plan", () => {
    expect([
      membershipPrice("starter"),
      membershipPrice("professional"),
      membershipPrice("business"),
    ]).toEqual([24_900, 59_900, 150_000]);
    expect([membershipPrice("enterprise"), membershipPrice("gold")]).toEqual([null, null]);
  });
  it("stores the order with the server's price before asking the provider for a link", async () => {
    const log: string[] = [];
    const value = deps(log);
    const result = await createMembershipCheckout(value, input);
    expect(result).toMatchObject({
      ok: true,
      amountMinor: 24_900,
      currency: "USD",
      expiresAt: "2026-11-01T13:00:00.000Z",
    });
    expect(log).toEqual(["store", "provider"]);
    const stored = vi.mocked(value.storeOrder).mock.calls[0]![0];
    expect(stored.orderRef).toMatch(/^kv_[A-Za-z0-9_-]{24,64}$/);
    expect(stored.asset?.amount).toBe("249.00");
    expect(value.createMakaPayLink).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "249.00", orderId: stored.orderRef }),
    );
  });
  it("asks the provider nothing when the order cannot be stored, the plan is not sold or the provider is off", async () => {
    const failing = {
      ...deps(),
      storeOrder: async () => {
        throw new Error("x");
      },
    };
    expect(await createMembershipCheckout(failing, input)).toEqual({
      ok: false,
      error: "order_not_stored",
    });
    expect(failing.createMakaPayLink).not.toHaveBeenCalled();
    const value = deps();
    expect(await createMembershipCheckout(value, { ...input, planCode: "enterprise" })).toEqual({
      ok: false,
      error: "invalid_plan",
    });
    for (const provider of ["tilopay", "dlocal"] as const)
      expect(await createMembershipCheckout(value, { ...input, provider })).toEqual({
        ok: false,
        error: "provider_disabled",
      });
    expect(await createMembershipCheckout(value, { ...input, provider: "paypal" })).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(await createMembershipCheckout({ ...value, makaPayAsset: () => null }, input)).toEqual({
      ok: false,
      error: "not_configured",
    });
    expect(value.storeOrder).not.toHaveBeenCalled();
  });
  it("creates and binds a server-priced PayPal order after storing it, with no client-supplied asset", async () => {
    const value = { ...deps(), paypalReady: () => true };
    const result = await createMembershipCheckout(value, { ...input, provider: "paypal" });
    expect(result).toMatchObject({
      ok: true,
      amountMinor: 24_900,
      currency: "USD",
      url: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-ORDER-123",
    });
    const stored = vi.mocked(value.storeOrder).mock.calls[0]![0];
    expect(stored.asset).toBeNull();
    expect(value.createPayPalOrder).toHaveBeenCalledWith(
      expect.objectContaining({ amount: "249.00", orderRef: stored.orderRef }),
    );
    expect(value.linkPayPalOrder).toHaveBeenCalledWith(stored.orderRef, "PAYPAL-ORDER-123");
  });
  it("declares no provider recurring, and Tilopay and dLocal disabled with their requirements", () => {
    expect(
      PROVIDER_STATES.every((item) => item.recurring === false && item.requirements.length > 0),
    ).toBe(true);
    expect(
      PROVIDER_STATES.filter((item) => item.code === "disabled").map((item) => item.id),
    ).toEqual(["tilopay", "dlocal"]);
  });

  it("keeps MakaPay checkout closed until activation, complete merchant settings, and an explicit USD token declaration", () => {
    const configured = {
      ...makaPayVars,
      KYNOVA_MEMBERSHIP_PROVIDERS: "makapay",
      MAKAPAY_TOKEN_CURRENCY: "USD",
    };
    expect(membershipCheckoutDepsFromEnv(makaPayVars).makaPayAsset()).toBeNull();
    expect(
      membershipCheckoutDepsFromEnv({ ...configured, MAKAPAY_TOKEN_CURRENCY: "" }).makaPayAsset(),
    ).toBeNull();
    expect(membershipCheckoutDepsFromEnv(configured).makaPayAsset()).toEqual({
      token: TOKEN,
      chainId: "137",
      merchant: MERCHANT,
    });
  });
});

describe("from a KYNOVA settlement to the Partners engine", () => {
  const program = "tenant-kynova";
  const at = "2026-10-01T10:00:00.000Z";
  const referred = (): PartnerState => {
    const base = { tenantId: program, actor: "jeffrey", at };
    let { state } = applyPartnerEvents(newPartnerState(), [
      { ...base, type: "program.create" },
      {
        ...base,
        actor: "ana",
        type: "partner.register",
        name: "Ana",
        email: "ana@partner.test",
        kind: "person",
      },
    ]);
    const partner = state.partners[0]!;
    const result = applyPartnerEvents(state, [
      { ...base, type: "partner.approve", partnerId: partner.id },
      {
        ...base,
        actor: "system",
        type: "referral.signup",
        code: partner.code,
        clientRef: "tenant-client",
        name: "Cliente",
        email: "dueno@cliente.test",
      },
    ]);
    expect(result.errors).toEqual([]);
    state = result.state;
    return state;
  };
  const apply = (state: PartnerState, events: readonly PartnerEvent[]) =>
    events.reduce((current, event) => {
      const result = reducePartners(current, event);
      expect(result.error, result.error).toBeUndefined();
      return result.state;
    }, state);

  it("accrues 5 % of an applied US$249 payment, held for the 7-day safety window, and counts a redelivery once", () => {
    const bridged = partnerEventsForMembership(program, "makapay", answer());
    const state = apply(referred(), bridged.events);
    expect(state.commissions[0]).toMatchObject({
      amountMicros: 12_450_000,
      bps: 500,
      status: "validating",
      invoiceId: "makapay:pay_1",
      validUntil: "2026-11-08T12:00:00.000Z",
    });
    const again = partnerEventsForMembership(program, "makapay", answer({ duplicate: true }));
    expect(reducePartners(state, again.events[0]!).errorCode).toBe("duplicate");
  });
  it("voids on a full refund, sends a partial one to a person and never repeats a redelivered reversal", () => {
    const state = apply(
      referred(),
      partnerEventsForMembership(program, "makapay", answer()).events,
    );
    const refund = answer({
      kind: "refund",
      disposition: "recorded",
      occurredAt: "2026-11-02T12:00:00.000Z",
      fullyReversed: true,
    });
    expect(
      apply(state, partnerEventsForMembership(program, "makapay", refund).events).commissions[0]!
        .status,
    ).toBe("voided");
    expect(
      partnerEventsForMembership(program, "makapay", { ...refund, fullyReversed: false }),
    ).toEqual({ events: [], review: "partial_adjustment_pending" });
    expect(
      partnerEventsForMembership(program, "makapay", { ...refund, duplicate: true }).events,
    ).toEqual([]);
  });
  it("gives nothing for a notification the ledger refused, held, reconciled apart or did not know, so a notification that is not valid can never earn a commission", () => {
    for (const disposition of [
      "held",
      "rejected",
      "mismatch",
      "duplicate_order_payment",
      "unknown_order",
      "unknown_payment",
      "conflict",
    ] as const) {
      expect(
        partnerEventsForMembership(program, "paypal", answer({ disposition })).events,
        disposition,
      ).toEqual([]);
    }
    // a payment that was only RECORDED as an adjustment is not a payment either
    expect(
      partnerEventsForMembership(
        program,
        "paypal",
        answer({ kind: "payment", disposition: "recorded" }),
      ).events,
    ).toEqual([]);
  });
  it("gives nothing for money the ledger did not apply, another currency or KYNOVA paying itself", () => {
    expect(
      partnerEventsForMembership(program, "paypal", answer({ disposition: "mismatch" })).events,
    ).toEqual([]);
    expect(partnerEventsForMembership(program, "paypal", answer({ disposition: "held" }))).toEqual({
      events: [],
      review: "payment_held_by_the_ledger",
    });
    expect(partnerEventsForMembership(program, "paypal", answer({ currency: "CRC" }))).toEqual({
      events: [],
      review: "currency_conversion_pending",
    });
    expect(
      partnerEventsForMembership(program, "paypal", answer({ tenantId: program })).events,
    ).toEqual([]);
  });
});
