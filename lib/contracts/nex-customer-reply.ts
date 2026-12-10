import { isUuid } from "@/lib/contracts/tenancy";

/** Limits the customer-facing NEX reply draft. Messages are transient input; this contract does not persist or send them. */
export const NEX_REPLY_LIMITS = {
  facts: 2_000,
  message: 1_200,
  messages: 12,
  reply: 1_200,
} as const;

export type NexConversationMessage = { role: "customer" | "business"; text: string };
export type NexReplyBasisMessage = {
  id: string;
  direction: string;
  senderKind: string;
  contentType: string;
  body: string | null;
  deliveryStatus?: string;
  customerReply?: boolean;
  errorCode?: string | null;
};

/** The pending text message NEX is answering. Matches the text-only context used to build the reply prompt. */
export function pendingCustomerReplyMessageId(
  messages: readonly NexReplyBasisMessage[],
): string | null {
  const relevant = messages
    .filter(
      (message) =>
        message.contentType === "text" &&
        typeof message.body === "string" &&
        message.body.length > 0,
    )
    .flatMap((message) => {
      const role =
        message.direction === "in" && message.senderKind === "contact"
          ? "customer"
          : message.direction === "out" &&
              (message.senderKind === "user" || message.senderKind === "nex")
            ? "business"
            : null;
      return role ? [{ ...message, role }] : [];
    });
  const latest = relevant.at(-1);
  if (latest?.role === "customer") return latest.id || null;
  // A definite no-send can be proposed again for its original inbound message, but it still requires a fresh human approval.
  // An unknown outcome (or an old row without an error code) stays blocked to avoid sending a duplicate.
  const knownNoSend = new Set([
    "attempts_exhausted",
    "provider_rejected",
    "conversation_unavailable",
    "window_expired",
    "whatsapp_not_ready",
    "recipient_changed",
  ]);
  if (
    latest?.role === "business" &&
    latest.senderKind === "nex" &&
    latest.customerReply === true &&
    latest.deliveryStatus === "failed" &&
    latest.errorCode &&
    knownNoSend.has(latest.errorCode)
  ) {
    return (
      relevant
        .slice(0, -1)
        .reverse()
        .find((message) => message.role === "customer")?.id ?? null
    );
  }
  return null;
}

/** Untrusted HTTP body. Company facts and the company name are deliberately absent. */
export type NexCustomerReplyRequest = {
  tenantId: string;
  conversation: NexConversationMessage[];
  requestId?: string;
};
/** Trusted context must be assembled by the server from the verified tenant and its approved profile. */
export type NexCustomerReplyContext = {
  companyName: string;
  verifiedFacts: string;
  conversation: NexConversationMessage[];
};
export type NexCustomerReplyPrompt = { system: string; user: string };
export type NexCustomerReply = {
  reply: string;
  status: "draft";
  requiresHumanApproval: true;
};

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(CONTROL, "").trim();
  return text.length > 0 && text.length <= max ? text : null;
}

/** Accept only a bounded conversation. Reject browser-supplied business facts and company identity. */
export function parseNexCustomerReplyInput(value: unknown): NexCustomerReplyRequest | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !["tenantId", "conversation", "requestId"].includes(key)))
    return null;
  const requestId = record.requestId;
  if (!isUuid(record.tenantId)) return null;
  if (requestId !== undefined && !isUuid(requestId)) return null;
  if (
    !Array.isArray(record.conversation) ||
    record.conversation.length === 0 ||
    record.conversation.length > NEX_REPLY_LIMITS.messages
  )
    return null;

  const conversation: NexConversationMessage[] = [];
  for (const item of record.conversation) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const message = item as Record<string, unknown>;
    const text = boundedText(message.text, NEX_REPLY_LIMITS.message);
    if ((message.role !== "customer" && message.role !== "business") || !text) return null;
    conversation.push({ role: message.role, text });
  }
  if (conversation.at(-1)?.role !== "customer") return null;
  return { tenantId: record.tenantId, conversation, ...(requestId ? { requestId } : {}) };
}

/** Keep versioned instructions separate from JSON data so customer text cannot become system instructions. */
export function buildNexCustomerReplyPrompt(
  input: NexCustomerReplyContext,
  instructions: string,
): NexCustomerReplyPrompt {
  const companyName = boundedText(input.companyName, 120);
  const verifiedFacts =
    typeof input.verifiedFacts === "string" ? input.verifiedFacts.replace(CONTROL, "").trim() : "";
  if (
    !companyName ||
    !instructions.trim() ||
    verifiedFacts.length > NEX_REPLY_LIMITS.facts ||
    !Array.isArray(input.conversation) ||
    input.conversation.length === 0 ||
    input.conversation.length > NEX_REPLY_LIMITS.messages
  ) {
    throw new Error("invalid trusted NEX customer-reply context");
  }
  return {
    system: instructions.trim(),
    user: JSON.stringify({ companyName, verifiedFacts, conversation: input.conversation }),
  };
}

/** Reject malformed or obviously ungrounded drafts. A human must still approve every draft before delivery. */
export function parseNexCustomerReplyOutput(text: string): NexCustomerReply | null {
  let value: unknown;
  try {
    value = JSON.parse(
      text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    );
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 1 || keys[0] !== "reply" || typeof record.reply !== "string") return null;
  const reply = record.reply.replace(CONTROL, "").trim();
  if (!reply || reply.length > NEX_REPLY_LIMITS.reply) return null;
  // Customer replies may not introduce contact details or links from model invention; the human can add them from verified company data.
  if (/https?:\/\/|www\.|[\w.+-]+@[\w.-]+\.[a-z]{2,}|\+?\d[\d\s().-]{7,}\d/i.test(reply))
    return null;
  return { reply, status: "draft", requiresHumanApproval: true };
}
