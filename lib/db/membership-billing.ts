import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseLedgerAnswer,
  type ChainAsset,
  type LedgerAnswer,
  type MembershipProvider,
  type PaymentNotice,
} from "@/lib/contracts/membership-payments";
import { BackendError, errorOf } from "./backend";

// The membership orders and settlements (ADR-0041; migrations are applied only to the development project). SERVER ONLY: these functions run with the
// service key, which can execute them and cannot read or write a table. The database decides what a payment is worth against the stored order.

export type NewMembershipOrder = {
  tenantId: string;
  subscriptionId: string;
  provider: MembershipProvider;
  orderRef: string;
  planCode: string;
  amountMinor: number;
  currency: string;
  asset: ChainAsset | null;
  expiresAt: string;
};

export async function createMembershipOrder(
  client: SupabaseClient,
  order: NewMembershipOrder,
): Promise<void> {
  const { data, error } = await client.rpc("create_membership_order", {
    p_tenant: order.tenantId,
    p_subscription: order.subscriptionId,
    p_provider: order.provider,
    p_order_ref: order.orderRef,
    p_plan_code: order.planCode,
    p_amount_minor: order.amountMinor,
    p_currency: order.currency,
    p_asset: order.asset,
    p_expires_at: order.expiresAt,
  });
  if (error) throw errorOf(error);
  if (typeof data !== "string") throw new BackendError("unavailable");
}

export async function prepareMembershipSubscription(
  client: SupabaseClient,
  tenantId: string,
  planCode: string,
  timeZone: string,
): Promise<string> {
  const { data, error } = await client.rpc("prepare_membership_subscription", {
    p_tenant: tenantId,
    p_plan_code: planCode,
    p_timezone: timeZone,
  });
  if (error) throw errorOf(error);
  if (typeof data !== "string" || !/^[0-9a-f-]{36}$/i.test(data))
    throw new BackendError("unavailable");
  return data;
}

export async function linkPayPalMembershipOrder(
  client: SupabaseClient,
  orderRef: string,
  providerOrderId: string,
): Promise<void> {
  const { data, error } = await client.rpc("link_paypal_membership_order", {
    p_order_ref: orderRef,
    p_provider_order_id: providerOrderId,
  });
  if (error) throw errorOf(error);
  if (data !== true) throw new BackendError("conflict");
}

export type PayPalMembershipOrder = {
  tenantId: string;
  subscriptionId: string;
  orderRef: string;
  planCode: string;
  amountMinor: number;
  currency: string;
  status: "open" | "paid" | "cancelled";
  expiresAt: string;
};

export async function membershipOrderForPayPalCapture(
  client: SupabaseClient,
  providerOrderId: string,
): Promise<PayPalMembershipOrder | null> {
  const { data, error } = await client.rpc("membership_order_for_paypal_capture", {
    p_provider_order_id: providerOrderId,
  });
  if (error) throw errorOf(error);
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const value = data as Record<string, unknown>;
  if (
    typeof value.tenantId !== "string" ||
    typeof value.subscriptionId !== "string" ||
    typeof value.orderRef !== "string" ||
    typeof value.planCode !== "string" ||
    typeof value.amountMinor !== "number" ||
    !Number.isSafeInteger(value.amountMinor) ||
    typeof value.currency !== "string" ||
    !(value.status === "open" || value.status === "paid" || value.status === "cancelled") ||
    typeof value.expiresAt !== "string"
  )
    return null;
  return {
    tenantId: value.tenantId,
    subscriptionId: value.subscriptionId,
    orderRef: value.orderRef,
    planCode: value.planCode,
    amountMinor: value.amountMinor,
    currency: value.currency,
    status: value.status,
    expiresAt: value.expiresAt,
  };
}

const answer = (data: unknown): LedgerAnswer => {
  const parsed = parseLedgerAnswer(data);
  if (!parsed) throw new BackendError("unavailable");
  return parsed;
};

/** Call ONLY with a notice whose origin the adapter verified. */
export async function applyMembershipPayment(
  client: SupabaseClient,
  provider: MembershipProvider,
  notice: Extract<PaymentNotice, { type: "payment" }>,
  contentHash: string,
): Promise<LedgerAnswer> {
  if (!notice.orderRef) throw new BackendError("unavailable");
  const { data, error } = await client.rpc("apply_membership_payment", {
    p_provider: provider,
    p_order_ref: notice.orderRef,
    p_external_event_id: notice.externalEventId,
    p_payment_id: notice.paymentId,
    p_amount_minor: notice.amountMinor,
    p_currency: notice.currency,
    p_asset: notice.asset,
    p_fee_minor: notice.feeMinor,
    p_confirmed_at: notice.confirmedAt,
    p_content_hash: contentHash,
  });
  if (error) throw errorOf(error);
  return answer(data);
}

export async function recordMembershipAdjustment(
  client: SupabaseClient,
  provider: MembershipProvider,
  notice: Extract<PaymentNotice, { type: "adjustment" }>,
  contentHash: string,
): Promise<LedgerAnswer> {
  const { data, error } = await client.rpc("record_membership_adjustment", {
    p_provider: provider,
    p_external_event_id: notice.externalEventId,
    p_payment_id: notice.paymentId,
    p_kind: notice.kind,
    p_amount_minor: notice.amountMinor,
    p_currency: notice.currency,
    p_occurred_at: notice.occurredAt,
    p_content_hash: contentHash,
  });
  if (error) throw errorOf(error);
  return answer(data);
}
