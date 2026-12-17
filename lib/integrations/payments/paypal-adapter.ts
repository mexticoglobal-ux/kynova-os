// PayPal membership notifications (one-time Orders capture and its refund). Origin is verified by PayPal itself: POST /v1/notifications/verify-webhook-signature with the five transmission
// headers, our webhook id and the event; only `verification_status: "SUCCESS"` counts (https://developer.paypal.com/api/webhooks/v1/verify-webhook-signature-post, read 2026-12-03).
// The event is spliced into that request EXACTLY as it arrived (PayPal warns against re-serializing it).
// Checkout uses one-time Orders v2 only. Automatic subscriptions, reversals and disputes are not built.

import {
  toMinor,
  type VerificationResult,
  type WebhookAdapter,
  type PaymentNotice,
} from "@/lib/contracts/membership-payments";

export type PayPalConfig = {
  clientId: string;
  clientSecret: string;
  webhookId: string;
  environment: "sandbox" | "live";
};
export type PayPalMerchantConfig = Pick<PayPalConfig, "clientId" | "clientSecret" | "environment">;
export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
export const payPalBase = (environment: PayPalConfig["environment"]) =>
  environment === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const ID = /^[A-Za-z0-9-]{5,64}$/;

function trustedCertUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "paypal.com" || url.hostname.endsWith(".paypal.com"))
    );
  } catch {
    return false;
  }
}

const money = (value: unknown): { minor: number; currency: string } | null => {
  if (!isRecord(value) || typeof value.currency_code !== "string") return null;
  const minor = toMinor(value.value, value.currency_code);
  return minor === null || minor <= 0 ? null : { minor, currency: value.currency_code };
};

async function payPalAccessToken(
  config: PayPalMerchantConfig,
  fetcher: Fetcher,
): Promise<string | null> {
  try {
    const token = await fetcher(`${payPalBase(config.environment)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(10_000),
    });
    const granted = (await token.json()) as { access_token?: unknown };
    return token.ok && typeof granted.access_token === "string" ? granted.access_token : null;
  } catch {
    return null;
  }
}

/** The approval page of the environment the order was created in: a sandbox page is never offered for a live order, nor the other way round. */
const approvedUrl = (value: unknown, environment: PayPalConfig["environment"]): value is string => {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      url.hostname === (environment === "live" ? "www.paypal.com" : "www.sandbox.paypal.com") &&
      url.pathname === "/checkoutnow"
    );
  } catch {
    return false;
  }
};

export type PayPalOrderResult =
  | { ok: true; orderId: string; url: string }
  | { ok: false; error: "provider_unavailable" | "invalid_provider_response" };

/** One-time Orders v2 checkout; amount and return locations are selected by our server. */
export async function createPayPalOrder(
  config: PayPalMerchantConfig,
  input: {
    orderRef: string;
    amount: string;
    description: string;
    returnUrl: string;
    cancelUrl: string;
  },
  fetcher: Fetcher,
): Promise<PayPalOrderResult> {
  const token = await payPalAccessToken(config, fetcher);
  if (!token) return { ok: false, error: "provider_unavailable" };
  try {
    const response = await fetcher(`${payPalBase(config.environment)}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        "PayPal-Request-Id": input.orderRef,
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: input.orderRef,
            invoice_id: input.orderRef,
            description: input.description,
            amount: { currency_code: "USD", value: input.amount },
          },
        ],
        application_context: {
          return_url: input.returnUrl,
          cancel_url: input.cancelUrl,
          user_action: "PAY_NOW",
        },
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const result: unknown = await response.json();
    if (!response.ok || !isRecord(result) || typeof result.id !== "string" || !ID.test(result.id))
      return { ok: false, error: "provider_unavailable" };
    const links = Array.isArray(result.links) ? result.links : [];
    const link = links.find((item) => isRecord(item) && item.rel === "approve");
    if (!isRecord(link) || !approvedUrl(link.href, config.environment))
      return { ok: false, error: "invalid_provider_response" };
    return { ok: true, orderId: result.id, url: link.href };
  } catch {
    return { ok: false, error: "provider_unavailable" };
  }
}

export type PayPalCaptureResult =
  | { ok: true; notice: Extract<PaymentNotice, { type: "payment" }>; contentHash: string }
  | { ok: false; error: "provider_unavailable" | "order_mismatch" | "not_approved" };

function captureNotice(
  order: Record<string, unknown>,
  expectedOrderRef: string,
): Extract<PaymentNotice, { type: "payment" }> | null {
  if (
    order.status !== "COMPLETED" ||
    !Array.isArray(order.purchase_units) ||
    order.purchase_units.length !== 1
  )
    return null;
  const unit = order.purchase_units[0];
  if (
    !isRecord(unit) ||
    unit.custom_id !== expectedOrderRef ||
    !isRecord(unit.payments) ||
    !Array.isArray(unit.payments.captures) ||
    unit.payments.captures.length !== 1
  )
    return null;
  const capture = unit.payments.captures[0];
  if (
    !isRecord(capture) ||
    capture.status !== "COMPLETED" ||
    typeof capture.id !== "string" ||
    !ID.test(capture.id)
  )
    return null;
  const amount = money(capture.amount);
  const at =
    typeof capture.create_time === "string" && !Number.isNaN(Date.parse(capture.create_time))
      ? new Date(capture.create_time).toISOString()
      : null;
  if (!amount || !at) return null;
  const fee = isRecord(capture.seller_receivable_breakdown)
    ? money(capture.seller_receivable_breakdown.paypal_fee)
    : null;
  return {
    type: "payment",
    externalEventId: `capture-${capture.id}`,
    paymentId: capture.id,
    orderRef: expectedOrderRef,
    amountMinor: amount.minor,
    currency: amount.currency,
    asset: null,
    feeMinor: fee && fee.currency === amount.currency ? fee.minor : null,
    confirmedAt: at,
  };
}

/**
 * Retrieves and, when approved, captures the stored PayPal order. A repeated return reads the completed order and uses the same idempotent payment id.
 * `expected` is what OUR stored order says it costs: the PayPal order must say the same BEFORE anything is captured, so money is never taken for an order that is not ours to settle.
 */
export async function capturePayPalOrder(
  config: PayPalMerchantConfig,
  input: { orderId: string; orderRef: string; expected: { amountMinor: number; currency: string } },
  fetcher: Fetcher,
): Promise<PayPalCaptureResult> {
  if (!ID.test(input.orderId)) return { ok: false, error: "order_mismatch" };
  const token = await payPalAccessToken(config, fetcher);
  if (!token) return { ok: false, error: "provider_unavailable" };
  const base = payPalBase(config.environment);
  try {
    const read = await fetcher(`${base}/v2/checkout/orders/${encodeURIComponent(input.orderId)}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    let order: unknown = await read.json();
    if (
      !read.ok ||
      !isRecord(order) ||
      order.id !== input.orderId ||
      order.intent !== "CAPTURE" ||
      !Array.isArray(order.purchase_units) ||
      order.purchase_units.length !== 1 ||
      !isRecord(order.purchase_units[0]) ||
      order.purchase_units[0].custom_id !== input.orderRef
    ) {
      return { ok: false, error: "order_mismatch" };
    }
    const priced = money(order.purchase_units[0].amount);
    if (
      !priced ||
      priced.minor !== input.expected.amountMinor ||
      priced.currency !== input.expected.currency
    )
      return { ok: false, error: "order_mismatch" };
    if (order.status === "APPROVED") {
      const capture = await fetcher(
        `${base}/v2/checkout/orders/${encodeURIComponent(input.orderId)}/capture`,
        {
          method: "POST",
          headers: {
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
            "PayPal-Request-Id": `capture-${input.orderId}`,
          },
          body: "{}",
          signal: AbortSignal.timeout(15_000),
        },
      );
      order = await capture.json();
      if (!capture.ok) return { ok: false, error: "provider_unavailable" };
    }
    if (!isRecord(order)) return { ok: false, error: "provider_unavailable" };
    const notice = captureNotice(order, input.orderRef);
    if (!notice) {
      // not paid yet: still waiting for the buyer, or PayPal holds the capture for review (a later PAYMENT.CAPTURE.COMPLETED settles it)
      const units = Array.isArray(order.purchase_units) ? order.purchase_units : [];
      const held =
        isRecord(units[0]) &&
        isRecord(units[0].payments) &&
        Array.isArray(units[0].payments.captures) &&
        units[0].payments.captures.some((item) => isRecord(item) && item.status === "PENDING");
      return {
        ok: false,
        error:
          order.status === "APPROVED" || order.status === "CREATED" || held
            ? "not_approved"
            : "order_mismatch",
      };
    }
    // Hash the normalized, verified facts so a repeated PayPal GET with harmless response-field changes stays idempotent.
    const encoded = new TextEncoder().encode(
      JSON.stringify({ providerOrderId: input.orderId, notice }),
    );
    const digest = await crypto.subtle.digest("SHA-256", encoded);
    const contentHash = [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    return { ok: true, notice, contentHash };
  } catch {
    return { ok: false, error: "provider_unavailable" };
  }
}

export function normalizePayPalEvent(event: Record<string, unknown>): PaymentNotice | null {
  const { id, event_type: type, resource } = event;
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{5,100}$/.test(id) || typeof type !== "string")
    return null;
  if (type === "CHECKOUT.ORDER.APPROVED") {
    if (!isRecord(resource) || typeof resource.id !== "string" || !ID.test(resource.id))
      return null;
    return { type: "paypal_order_approved", providerOrderId: resource.id };
  }
  if (type === "PAYMENT.CAPTURE.COMPLETED" || type === "PAYMENT.CAPTURE.REFUNDED") {
    if (!isRecord(resource) || typeof resource.id !== "string" || !ID.test(resource.id))
      return null;
    const amount = money(resource.amount);
    const at =
      typeof resource.create_time === "string" && !Number.isNaN(Date.parse(resource.create_time))
        ? new Date(resource.create_time).toISOString()
        : null;
    if (!amount || !at) return null;
    if (type === "PAYMENT.CAPTURE.COMPLETED") {
      // a capture that does not SAY it is completed is not money received
      if (resource.status !== "COMPLETED")
        return { type: "unsupported", reason: "capture_not_completed" };
      const relatedIds =
        isRecord(resource.supplementary_data) && isRecord(resource.supplementary_data.related_ids)
          ? resource.supplementary_data.related_ids
          : null;
      const providerOrderId =
        typeof relatedIds?.order_id === "string" && ID.test(relatedIds.order_id)
          ? relatedIds.order_id
          : null;
      const orderRef =
        typeof resource.custom_id === "string" &&
        /^kv_[A-Za-z0-9_-]{24,64}$/.test(resource.custom_id)
          ? resource.custom_id
          : null;
      if (!providerOrderId && !orderRef)
        return { type: "unsupported", reason: "capture_without_order_reference" };
      const fee = isRecord(resource.seller_receivable_breakdown)
        ? money(resource.seller_receivable_breakdown.paypal_fee)
        : null;
      return {
        type: "payment",
        externalEventId: id,
        paymentId: resource.id,
        orderRef,
        ...(providerOrderId ? { providerOrderId } : {}),
        amountMinor: amount.minor,
        currency: amount.currency,
        asset: null,
        feeMinor: fee && fee.currency === amount.currency ? fee.minor : null,
        confirmedAt: at,
      };
    }
    const up = Array.isArray(resource.links)
      ? resource.links.find((link) => isRecord(link) && link.rel === "up")
      : undefined;
    const captureId =
      isRecord(up) && typeof up.href === "string"
        ? /\/captures\/([A-Za-z0-9-]{5,64})$/.exec(up.href)?.[1]
        : undefined;
    if (!captureId) return { type: "unsupported", reason: "refund_without_capture" };
    return {
      type: "adjustment",
      externalEventId: id,
      paymentId: captureId,
      kind: "refund",
      amountMinor: amount.minor,
      currency: amount.currency,
      occurredAt: at,
    };
  }
  // money may be moving and this code does not read these safely yet
  if (
    type.startsWith("PAYMENT.SALE.") ||
    type === "PAYMENT.CAPTURE.REVERSED" ||
    type.startsWith("CUSTOMER.DISPUTE.") ||
    type.startsWith("RISK.DISPUTE.")
  )
    return { type: "unsupported", reason: type };
  return { type: "ignored", reason: type };
}

export function payPalAdapter(config: PayPalConfig, fetcher: Fetcher): WebhookAdapter {
  return {
    provider: "paypal",
    async verify(rawBody, headers): Promise<VerificationResult> {
      const transmission = {
        auth_algo: headers.get("paypal-auth-algo"),
        cert_url: headers.get("paypal-cert-url"),
        transmission_id: headers.get("paypal-transmission-id"),
        transmission_sig: headers.get("paypal-transmission-sig"),
        transmission_time: headers.get("paypal-transmission-time"),
      };
      if (
        Object.values(transmission).some((value) => !value) ||
        !trustedCertUrl(transmission.cert_url as string)
      )
        return { ok: false, error: "invalid_signature" };
      let event: unknown;
      try {
        event = JSON.parse(rawBody);
      } catch {
        return { ok: false, error: "invalid_payload" };
      }
      if (!isRecord(event)) return { ok: false, error: "invalid_payload" };

      const base = payPalBase(config.environment);
      let verdict: unknown;
      try {
        const token = await fetcher(`${base}/v1/oauth2/token`, {
          method: "POST",
          headers: {
            authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "grant_type=client_credentials",
          signal: AbortSignal.timeout(10_000),
        });
        const granted = (await token.json()) as { access_token?: unknown };
        if (!token.ok || typeof granted.access_token !== "string")
          return { ok: false, error: "verification_unavailable" };
        const fields = JSON.stringify({ ...transmission, webhook_id: config.webhookId });
        const check = await fetcher(`${base}/v1/notifications/verify-webhook-signature`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${granted.access_token}`,
            "content-type": "application/json",
          },
          body: `${fields.slice(0, -1)},"webhook_event":${rawBody}}`,
          signal: AbortSignal.timeout(10_000),
        });
        if (!check.ok) return { ok: false, error: "verification_unavailable" };
        verdict = await check.json();
      } catch {
        return { ok: false, error: "verification_unavailable" };
      }
      if (!isRecord(verdict) || verdict.verification_status !== "SUCCESS")
        return { ok: false, error: "invalid_signature" };
      const notice = normalizePayPalEvent(event);
      return notice ? { ok: true, notice } : { ok: false, error: "invalid_payload" };
    },
  };
}
