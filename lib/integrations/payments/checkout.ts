// A membership checkout (ADR-0041): the price comes from the catalog on the server, the order is STORED first and only then is the provider asked for a payment link.
// MakaPay and PayPal Orders can create one. Nothing here activates anything: access changes only when a verified notification matches the stored order.

import { randomToken } from "@/lib/backend/crypto";
import {
  fromMinor,
  type ChainAsset,
  type MembershipProvider,
} from "@/lib/contracts/membership-payments";
import { PLANS } from "@/lib/contracts/platform/billing-catalog";
import type { MakaPayResult } from "@/lib/integrations/makapay/api";
import type { PayPalOrderResult } from "./paypal-adapter";
import { PROVIDER_STATES } from "./providers";

export const ORDER_MINUTES = 60;
export type CheckoutError =
  | "invalid_plan"
  | "provider_disabled"
  | "not_configured"
  | "order_not_stored"
  | "provider_unavailable";
export type CheckoutResult =
  | {
      ok: true;
      url: string;
      orderRef: string;
      amountMinor: number;
      currency: "USD";
      expiresAt: string;
    }
  | { ok: false; error: CheckoutError };

export type CheckoutDeps = {
  /** the on-chain destination, only when MakaPay is activated, configured and its token is declared a USD stable coin; otherwise null */
  makaPayAsset(): Omit<ChainAsset, "amount"> | null;
  storeOrder(order: {
    tenantId: string;
    subscriptionId: string;
    provider: MembershipProvider;
    orderRef: string;
    planCode: string;
    amountMinor: number;
    currency: string;
    asset: ChainAsset | null;
    expiresAt: string;
  }): Promise<void>;
  createMakaPayLink(input: {
    amount: string;
    orderId: string;
    description: string;
  }): Promise<MakaPayResult>;
  paypalReady(): boolean;
  createPayPalOrder(input: {
    orderRef: string;
    amount: string;
    description: string;
  }): Promise<PayPalOrderResult>;
  linkPayPalOrder(orderRef: string, providerOrderId: string): Promise<void>;
  now(): Date;
};

/** The monthly price of a self-serve platform plan, in USD cents, or null (custom and unknown plans are never sold here). */
export function membershipPrice(planCode: string): number | null {
  const plan = PLANS.find(
    (item) =>
      item.id === planCode && item.tenantId === "platform" && item.selfServe && !item.custom,
  );
  return plan && plan.monthlyMicros > 0 && plan.monthlyMicros % 10_000 === 0
    ? plan.monthlyMicros / 10_000
    : null;
}

/** The caller must already have verified that the person may buy for this company; the database checks the subscription and its plan again. */
export async function createMembershipCheckout(
  deps: CheckoutDeps,
  input: {
    tenantId: string;
    subscriptionId: string;
    planCode: string;
    provider: MembershipProvider;
  },
): Promise<CheckoutResult> {
  const amountMinor = membershipPrice(input.planCode);
  if (amountMinor === null) return { ok: false, error: "invalid_plan" };
  const checkoutKind = PROVIDER_STATES.find((item) => item.id === input.provider)?.checkout;
  if (checkoutKind === "none") return { ok: false, error: "provider_disabled" };
  if (!checkoutKind) return { ok: false, error: "provider_disabled" };
  if (input.provider === "makapay" && !deps.makaPayAsset())
    return { ok: false, error: "not_configured" };
  if (input.provider === "paypal" && !deps.paypalReady())
    return { ok: false, error: "not_configured" };

  const orderRef = `kv_${randomToken(24)}`;
  const amount = fromMinor(amountMinor);
  const expiresAt = new Date(deps.now().getTime() + ORDER_MINUTES * 60_000).toISOString();
  try {
    const destination = input.provider === "makapay" ? deps.makaPayAsset() : null;
    await deps.storeOrder({
      ...input,
      orderRef,
      amountMinor,
      currency: "USD",
      asset: destination ? { ...destination, amount } : null,
      expiresAt,
    });
  } catch {
    return { ok: false, error: "order_not_stored" };
  }
  if (input.provider === "makapay") {
    const link = await deps.createMakaPayLink({
      amount,
      orderId: orderRef,
      description: `Membresía KYNOVA ${input.planCode}`,
    });
    if (!link.ok)
      return {
        ok: false,
        error: link.error === "not_configured" ? "not_configured" : "provider_unavailable",
      };
    return { ok: true, url: link.url, orderRef, amountMinor, currency: "USD", expiresAt };
  }
  const order = await deps.createPayPalOrder({
    orderRef,
    amount,
    description: `Membresía KYNOVA ${input.planCode}`,
  });
  if (!order.ok) return { ok: false, error: "provider_unavailable" };
  try {
    await deps.linkPayPalOrder(orderRef, order.orderId);
  } catch {
    return { ok: false, error: "provider_unavailable" };
  }
  return { ok: true, url: order.url, orderRef, amountMinor, currency: "USD", expiresAt };
}
