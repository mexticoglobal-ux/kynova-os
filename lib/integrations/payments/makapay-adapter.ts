// MakaPay as a membership webhook adapter, over the existing verification (lib/integrations/makapay/webhook.ts): X-Signature = SHA-256(raw body + signing key), as the vendor's
// integration page states (https://makapay.io/es/integrations/api/, read 2026-12-03). That page states no timestamp window: replays are stopped by the ledger's idempotency.
// It reports no fee in the notification, and documents neither refunds nor automatic recurring charges: none is assumed.

import type { VerificationResult, WebhookAdapter } from "@/lib/contracts/membership-payments";
import type { MakaPayWebhookResult } from "@/lib/integrations/makapay/webhook";

export function makaPayAdapter(
  verify: (rawBody: string, signature: string | null) => Promise<MakaPayWebhookResult>,
): WebhookAdapter {
  return {
    provider: "makapay",
    async verify(rawBody, headers): Promise<VerificationResult> {
      const result = await verify(rawBody, headers.get("x-signature"));
      if (!result.ok)
        return {
          ok: false,
          error: result.error === "missing_secret" ? "not_configured" : result.error,
        };
      const { event } = result;
      if (event.event !== "payment.completed")
        return { ok: true, notice: { type: "ignored", reason: event.event } };
      // a completed payment without its on-chain transaction cannot be reconciled: left for a person
      if (!event.transactionHash)
        return {
          ok: true,
          notice: { type: "unsupported", reason: "completed_without_transaction" },
        };
      return {
        ok: true,
        notice: {
          type: "payment",
          externalEventId: `${event.paymentId}:${event.event}`,
          paymentId: event.paymentId,
          orderRef: event.orderId,
          amountMinor: null,
          currency: null,
          asset: {
            token: event.token,
            chainId: event.chainId,
            merchant: event.merchant,
            amount: event.amount,
          },
          feeMinor: null,
          confirmedAt: new Date(event.timestamp).toISOString(),
        },
      };
    },
  };
}
