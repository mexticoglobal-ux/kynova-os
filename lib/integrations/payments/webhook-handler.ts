// One door for the notifications of the membership providers. Order: provider enabled, size, ORIGIN (the adapter, over the raw body), then the ledger.
// Nothing reaches the database before the origin is verified; nothing is activated by a browser return (there is no such route). Answers carry no figures and no identifiers.

import { sha256Hex } from "@/lib/backend/crypto";
import {
  isMembershipProvider,
  type LedgerAnswer,
  type MembershipProvider,
  type PaymentNotice,
  type WebhookAdapter,
} from "@/lib/contracts/membership-payments";

export const MAX_WEBHOOK_BYTES = 256_000;

/**
 * What the ledger compares to tell a repeated delivery from an event id reused for different facts. It covers the FACTS of the notice (what was paid, to which order, by which event) and not the
 * bytes that carried them: a provider that resends the same event with another timestamp or another field order is a repeat, not a conflict that it would then retry for ever. When the
 * facts differ the hash differs, and the ledger refuses with `conflict`.
 */
export async function noticeHash(
  notice: Extract<PaymentNotice, { type: "payment" | "adjustment" }>,
): Promise<string> {
  const facts =
    notice.type === "payment"
      ? {
          type: notice.type,
          externalEventId: notice.externalEventId,
          paymentId: notice.paymentId,
          orderRef: notice.orderRef,
          providerOrderId: notice.providerOrderId ?? null,
          amountMinor: notice.amountMinor,
          currency: notice.currency,
          asset: notice.asset
            ? {
                token: notice.asset.token,
                chainId: notice.asset.chainId,
                merchant: notice.asset.merchant,
                amount: notice.asset.amount,
              }
            : null,
          feeMinor: notice.feeMinor,
        }
      : {
          type: notice.type,
          externalEventId: notice.externalEventId,
          paymentId: notice.paymentId,
          kind: notice.kind,
          amountMinor: notice.amountMinor,
          currency: notice.currency,
        };
  return sha256Hex(JSON.stringify(facts));
}

export type MembershipLedger = {
  applyPayment(
    provider: MembershipProvider,
    notice: Extract<PaymentNotice, { type: "payment" }>,
    contentHash: string,
  ): Promise<LedgerAnswer>;
  recordAdjustment(
    provider: MembershipProvider,
    notice: Extract<PaymentNotice, { type: "adjustment" }>,
    contentHash: string,
  ): Promise<LedgerAnswer>;
};
export type WebhookDeps = {
  /** null while the provider is disabled or not configured */ adapterFor(
    provider: MembershipProvider,
  ): Promise<WebhookAdapter | null>;
  ledger: MembershipLedger;
  /** Verified PayPal approval webhook: capture and settle without relying on the browser return. */ captureApprovedPayPalOrder?(
    providerOrderId: string,
  ): Promise<LedgerAnswer | { disposition: "closed" }>;
};

const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "private, no-store" },
  });

export async function handleMembershipWebhook(
  providerName: string,
  request: Request,
  deps: WebhookDeps,
): Promise<Response> {
  if (!isMembershipProvider(providerName)) return respond({ error: "unknown_provider" }, 404);
  const adapter = await deps.adapterFor(providerName).catch(() => null);
  if (!adapter) return respond({ error: "provider_disabled" }, 503);

  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_WEBHOOK_BYTES))
    return respond({ error: "too_large" }, 413);
  const raw = await request.text().catch(() => null);
  if (raw === null || new TextEncoder().encode(raw).length > MAX_WEBHOOK_BYTES)
    return respond({ error: "too_large" }, 413);

  const verified = await adapter
    .verify(raw, request.headers)
    .catch(() => ({ ok: false as const, error: "verification_unavailable" as const }));
  if (!verified.ok) {
    const status =
      verified.error === "invalid_signature"
        ? 401
        : verified.error === "invalid_payload"
          ? 400
          : 503;
    return respond({ error: verified.error }, status);
  }
  const { notice } = verified;
  if (notice.type === "ignored") return respond({ status: "ignored" });
  if (notice.type === "paypal_order_approved") {
    if (providerName !== "paypal" || !deps.captureApprovedPayPalOrder)
      return respond({ error: "provider_disabled" }, 503);
    try {
      const answer = await deps.captureApprovedPayPalOrder(notice.providerOrderId);
      if (answer.disposition === "closed") return respond({ status: "closed", duplicate: false });
      if (answer.disposition === "unknown_order") return respond({ error: "rejected" }, 404);
      if (answer.disposition === "unknown_payment") return respond({ error: "unavailable" }, 503);
      if (answer.disposition === "conflict") return respond({ error: "conflict" }, 409);
      return respond({ status: answer.disposition, duplicate: answer.duplicate });
    } catch {
      return respond({ error: "unavailable" }, 503);
    }
  }
  // not acknowledged on purpose: the provider keeps it and retries, and a person has to look
  if (notice.type === "unsupported") return respond({ error: "unsupported_event" }, 501);

  const contentHash = await noticeHash(notice);
  let answer: LedgerAnswer;
  try {
    answer =
      notice.type === "payment"
        ? await deps.ledger.applyPayment(providerName, notice, contentHash)
        : await deps.ledger.recordAdjustment(providerName, notice, contentHash);
  } catch {
    return respond({ error: "unavailable" }, 503);
  }
  if (answer.disposition === "unknown_order") return respond({ error: "rejected" }, 404);
  // a refund can arrive before its payment: ask for it again
  if (answer.disposition === "unknown_payment") return respond({ error: "unavailable" }, 503);
  if (answer.disposition === "conflict") return respond({ error: "conflict" }, 409);
  // mismatches and extra payments are stored for reconciliation: delivering them again would change nothing
  return respond({ status: answer.disposition, duplicate: answer.duplicate });
}
