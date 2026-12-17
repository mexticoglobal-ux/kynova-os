// Contract of the collections of KYNOVA memberships (ADR-0041): what a provider adapter hands over AFTER verifying a notification's origin, and what the ledger answers.
// Money is an integer in minor units with its currency; on-chain amounts are exact decimal strings. Nothing here is a company's own collections from its customers.

export const MEMBERSHIP_PROVIDERS = ["makapay", "paypal", "tilopay", "dlocal"] as const;
export type MembershipProvider = (typeof MEMBERSHIP_PROVIDERS)[number];
export const isMembershipProvider = (value: string): value is MembershipProvider =>
  (MEMBERSHIP_PROVIDERS as readonly string[]).includes(value);

export type ChainAsset = { token: string; chainId: string; merchant: string; amount: string };
export type AdjustmentKind = "refund" | "chargeback" | "reversal";

export type PaymentNotice =
  | { type: "paypal_order_approved"; providerOrderId: string }
  | {
      type: "payment";
      externalEventId: string;
      paymentId: string;
      /** The opaque reference of OUR stored order when included in the provider event; otherwise resolved from its provider order id. */ orderRef:
        string | null;
      /** Provider's stable order id, used to look up our stored order when the webhook omits our custom_id. */ providerOrderId?: string;
      /** null for an on-chain payment, which is judged by `asset` */ amountMinor: number | null;
      currency: string | null;
      asset: ChainAsset | null;
      /** null when the provider does not report it: never assumed to be zero */ feeMinor:
        number | null;
      confirmedAt: string;
    }
  | {
      type: "adjustment";
      externalEventId: string;
      paymentId: string;
      kind: AdjustmentKind;
      amountMinor: number;
      currency: string;
      occurredAt: string;
    }
  /** nothing to record (a failed or expired attempt, an unrelated event) */
  | { type: "ignored"; reason: string }
  /** it may move money and this code cannot read it safely: it is NOT acknowledged, so it stays visible at the provider for manual review */
  | { type: "unsupported"; reason: string };

export type VerificationError =
  "not_configured" | "invalid_signature" | "invalid_payload" | "verification_unavailable";
export type VerificationResult =
  { ok: true; notice: PaymentNotice } | { ok: false; error: VerificationError };

export type WebhookAdapter = {
  provider: MembershipProvider;
  /** `rawBody` is exactly what arrived: origin is verified over it before anything is read */
  verify(rawBody: string, headers: Headers): Promise<VerificationResult>;
};

export const DISPOSITIONS = [
  "applied",
  "held",
  "rejected",
  "mismatch",
  "duplicate_order_payment",
  "recorded",
  "unknown_order",
  "unknown_payment",
  "conflict",
] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
export type LedgerAnswer = {
  duplicate: boolean;
  disposition: Disposition;
  reason: string | null;
  tenantId: string | null;
  paymentId: string | null;
  kind: "payment" | AdjustmentKind | null;
  grossMinor: number | null;
  currency: string | null;
  occurredAt: string | null;
  periodStartsAt: string | null;
  planCode: string | null;
  fullyReversed: boolean;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const textOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** What the database answered, or null when it is not one of its answers. */
export function parseLedgerAnswer(value: unknown): LedgerAnswer | null {
  if (
    !isRecord(value) ||
    typeof value.duplicate !== "boolean" ||
    !(DISPOSITIONS as readonly unknown[]).includes(value.disposition)
  )
    return null;
  const gross = value.grossMinor;
  if (
    gross !== undefined &&
    gross !== null &&
    !(typeof gross === "number" && Number.isSafeInteger(gross) && gross > 0)
  )
    return null;
  const kind = value.kind;
  return {
    duplicate: value.duplicate,
    disposition: value.disposition as Disposition,
    reason: textOrNull(value.reason),
    tenantId: textOrNull(value.tenantId),
    paymentId: textOrNull(value.paymentId),
    kind:
      kind === "payment" || kind === "refund" || kind === "chargeback" || kind === "reversal"
        ? kind
        : null,
    grossMinor: typeof gross === "number" ? gross : null,
    currency: textOrNull(value.currency),
    occurredAt: textOrNull(value.occurredAt),
    periodStartsAt: textOrNull(value.periodStartsAt),
    planCode: textOrNull(value.planCode),
    fullyReversed: value.fullyReversed === true,
  };
}

const DECIMALS: Readonly<Record<string, number>> = { USD: 2, EUR: 2, MXN: 2, CRC: 2 };
/** "249.00" in USD -> 24900. Exact string arithmetic (no floating point); null for an unknown currency, a negative or a value with more decimals than the currency has. */
export function toMinor(value: unknown, currency: unknown): number | null {
  if (typeof value !== "string" || typeof currency !== "string") return null;
  const decimals = DECIMALS[currency];
  const match = /^(\d{1,12})(?:\.(\d+))?$/.exec(value);
  if (decimals === undefined || !match) return null;
  const fraction = match[2] ?? "";
  if (fraction.length > decimals) return null;
  const minor = Number(`${match[1]}${fraction.padEnd(decimals, "0")}`);
  return Number.isSafeInteger(minor) ? minor : null;
}

export const fromMinor = (minor: number, decimals = 2): string => {
  const digits = String(minor).padStart(decimals + 1, "0");
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
};
