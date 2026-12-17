import { isUuid } from "@/lib/contracts/tenancy";
import { isLocale, type Locale } from "@/lib/i18n/config";

export const NEX_CHAT_LIMITS = { messages: 12, messageChars: 2_000, totalChars: 8_000 } as const;

export type NexChatTurn = { role: "user" | "nex"; text: string };
export type NexChatInput = {
  tenantId: string;
  requestId: string;
  messages: NexChatTurn[];
  locale?: Locale;
};

/** Stable per-turn idempotency key for retries while the same conversation identity and history are loaded. */
export async function nexChatRequestId(input: {
  tenantId: string;
  userId: string;
  conversationId: string;
  turnIndex: number;
}): Promise<string> {
  if (
    !isUuid(input.tenantId) ||
    !isUuid(input.userId) ||
    !isUuid(input.conversationId) ||
    !Number.isSafeInteger(input.turnIndex) ||
    input.turnIndex < 0
  )
    throw new Error("invalid NEX chat turn identity");
  const digest = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        `nex.chat|${input.tenantId.toLowerCase()}|${input.userId.toLowerCase()}|${input.conversationId.toLowerCase()}|${input.turnIndex}`,
      ),
    ),
  );
  const bytes = digest.slice(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Only short text turns are accepted. The browser cannot supply system prompts, tools, provider names or company facts. */
export function parseNexChatInput(value: unknown): NexChatInput | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some(
      (key) => !["tenantId", "requestId", "messages", "locale"].includes(key),
    )
  )
    return null;
  if (record.locale !== undefined && !isLocale(record.locale)) return null;
  if (!isUuid(record.tenantId) || !isUuid(record.requestId) || !Array.isArray(record.messages))
    return null;
  if (record.messages.length < 1 || record.messages.length > NEX_CHAT_LIMITS.messages) return null;

  let total = 0;
  const messages: NexChatTurn[] = [];
  for (const item of record.messages) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) return null;
    const turn = item as Record<string, unknown>;
    if (Object.keys(turn).some((key) => key !== "role" && key !== "text")) return null;
    if ((turn.role !== "user" && turn.role !== "nex") || typeof turn.text !== "string") return null;
    const text = turn.text.replace(CONTROL, "").trim();
    if (!text || text.length > NEX_CHAT_LIMITS.messageChars) return null;
    total += text.length;
    if (total > NEX_CHAT_LIMITS.totalChars) return null;
    messages.push({ role: turn.role, text });
  }
  if (messages.at(-1)?.role !== "user") return null;
  return {
    tenantId: record.tenantId,
    requestId: record.requestId,
    messages,
    ...(record.locale !== undefined && { locale: record.locale }),
  };
}

/** Keep only plain, bounded text from the provider before rendering it. */
export function parseNexChatOutput(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(CONTROL, "").trim();
  return text.length > 0 && text.length <= 4_000 ? text : null;
}
