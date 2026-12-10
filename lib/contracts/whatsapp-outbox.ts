// The life cycle of an approved WhatsApp reply (ADR-0045): what a future sender claims, what it reports and what WhatsApp later says about delivery. Nothing here sends.
// Error values are CODES, never a provider's words: nothing with a message, a number or a token is meant to be stored or logged from them.

export const DELIVERY_STATUSES = ["sent", "delivered", "read", "failed"] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const isDeliveryStatus = (value: unknown): value is DeliveryStatus =>
  (DELIVERY_STATUSES as readonly unknown[]).includes(value);

export type DeliveryStatusEvent = {
  providerMessageId: string;
  status: DeliveryStatus;
  errorCode: string | null;
};
export type DeliveryRecord = "applied" | "ignored" | "unknown" | "rejected";

/** `accepted`: the provider took it. `retry`: it certainly did NOT take it and may later. `rejected`: it never will. `unknown`: nobody can say, so it is never retried by itself. */
export type OutboxResult =
  | { outcome: "accepted"; providerMessageId: string }
  | { outcome: "retry" | "rejected" | "unknown"; errorCode: string };
export type OutboxCompletion = {
  status: "pending" | "sending" | "sent" | "failed" | "cancelled";
  attempts: number;
  duplicate: boolean;
};

export type ClaimedReply = {
  id: string;
  tenantId: string;
  integrationAccountId: string;
  externalAccountId: string;
  conversationId: string;
  attempt: number;
  idempotencyKey: string;
  /** proves the result belongs to this claim; a secret of the moment, never logged */ claimToken: string;
  /** holds the number and the text: for the sender only */ payload: Record<string, unknown>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const TEXT_FIELDS = [
  "id",
  "tenantId",
  "integrationAccountId",
  "externalAccountId",
  "conversationId",
  "idempotencyKey",
  "claimToken",
] as const;

/** What the database handed out, or null when it is not its answer. */
export function parseClaimedReplies(value: unknown): ClaimedReply[] | null {
  if (!Array.isArray(value)) return null;
  const out: ClaimedReply[] = [];
  for (const item of value) {
    if (
      !isRecord(item) ||
      !TEXT_FIELDS.every((field) => typeof item[field] === "string" && item[field] !== "")
    )
      return null;
    if (
      typeof item.attempt !== "number" ||
      !Number.isInteger(item.attempt) ||
      item.attempt < 1 ||
      !isRecord(item.payload)
    )
      return null;
    out.push(item as unknown as ClaimedReply);
  }
  return out;
}

export function parseOutboxCompletion(value: unknown): OutboxCompletion | null {
  if (
    !isRecord(value) ||
    typeof value.attempts !== "number" ||
    typeof value.duplicate !== "boolean"
  )
    return null;
  const { status } = value;
  if (
    status !== "pending" &&
    status !== "sending" &&
    status !== "sent" &&
    status !== "failed" &&
    status !== "cancelled"
  )
    return null;
  return { status, attempts: value.attempts, duplicate: value.duplicate };
}
