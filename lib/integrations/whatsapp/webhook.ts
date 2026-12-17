// WhatsApp Business webhook, inbound side only (ADR-0024: the connector is simulated; ADR-0026: one contract for any provider). Pure functions: the verification
// challenge, the signature of Meta's notification and the normalization of TEXT messages to the platform's `NormalizedInbound`. Nothing here reads a secret, a
// database or a network: the caller hands in what is needed. Nothing here answers a person or sends anything.

import { hmacSha256Hex, timingSafeEqual } from "@/lib/backend/crypto";
import { isDeliveryStatus, type DeliveryStatusEvent } from "@/lib/contracts/whatsapp-outbox";
import type { NormalizedInbound } from "@/lib/integrations/types";

export const WHATSAPP_LIMITS = {
  bodyBytes: 256_000,
  entries: 20,
  changes: 20,
  messages: 100,
  text: 4_096,
  name: 120,
} as const;

/** What is kept of a text message. The account is not here: the database resolves it from the inbound key, never from the sender. */
export type InboundTextEvent = Omit<
  NormalizedInbound,
  "integrationAccountId" | "content" | "provider"
> & { provider: "whatsapp"; content: { type: "text"; text: string } };
export type StoredInbound = InboundTextEvent & { businessPhoneNumberId: string | null };

const CHALLENGE = /^[A-Za-z0-9_-]{1,200}$/;
/** Meta sends an integer; anything else is refused instead of being echoed back. */
export function verificationChallenge(
  params: URLSearchParams,
  expectedToken: string,
): string | null {
  const challenge = params.get("hub.challenge");
  const given = params.get("hub.verify_token");
  if (
    params.get("hub.mode") !== "subscribe" ||
    given === null ||
    !timingSafeEqual(given, expectedToken)
  )
    return null;
  return challenge !== null && CHALLENGE.test(challenge) ? challenge : null;
}

/** `X-Hub-Signature-256` is `sha256=` and the HMAC-SHA256 of the raw body with the app secret. Compared in constant time. */
export async function validSignature(
  rawBody: string,
  header: string | null,
  appSecret: string,
): Promise<boolean> {
  const match = /^sha256=([0-9a-f]{64})$/i.exec(header ?? "");
  if (!match || appSecret === "") return false;
  return timingSafeEqual(
    await hmacSha256Hex(appSecret, rawBody),
    (match[1] as string).toLowerCase(),
  );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const MESSAGE_ID = /^[A-Za-z0-9._=+/-]{1,300}$/;
const PHONE_ID = /^\d{5,20}$/;

function sentAt(timestamp: unknown): string | undefined {
  if (typeof timestamp !== "string" || !/^\d{9,12}$/.test(timestamp)) return undefined;
  const date = new Date(Number(timestamp) * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

/** A delivery notification, reduced to the id, the state and Meta's numeric code. Anything else about it (its words, the recipient) is dropped here. */
function deliveryStatus(value: unknown): DeliveryStatusEvent | null {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    !MESSAGE_ID.test(value.id) ||
    !isDeliveryStatus(value.status)
  )
    return null;
  const first = Array.isArray(value.errors) ? value.errors[0] : undefined;
  const code =
    isRecord(first) &&
    typeof first.code === "number" &&
    Number.isSafeInteger(first.code) &&
    first.code >= 0
      ? `meta_${first.code}`
      : null;
  return {
    providerMessageId: value.id,
    status: value.status,
    errorCode: value.status === "failed" ? code : null,
  };
}

/**
 * The text messages and delivery states of a notification, or null when the payload is not a WhatsApp notification or a text message is malformed. Every message that is not
 * text (media, buttons, reactions...) and every delivery state that cannot be read is counted as ignored. `receivedAt` is the server's clock, not the sender's.
 */
export function parseInboundTextEvents(
  payload: unknown,
  receivedAt: string,
): { events: StoredInbound[]; statuses: DeliveryStatusEvent[]; ignored: number } | null {
  if (
    !isRecord(payload) ||
    payload.object !== "whatsapp_business_account" ||
    !Array.isArray(payload.entry) ||
    payload.entry.length < 1 ||
    payload.entry.length > WHATSAPP_LIMITS.entries
  )
    return null;
  const events: StoredInbound[] = [];
  const statuses: DeliveryStatusEvent[] = [];
  let ignored = 0;
  for (const entry of payload.entry) {
    if (
      !isRecord(entry) ||
      !Array.isArray(entry.changes) ||
      entry.changes.length > WHATSAPP_LIMITS.changes
    )
      return null;
    for (const change of entry.changes) {
      if (!isRecord(change) || !isRecord(change.value)) return null;
      if (change.field !== "messages") {
        ignored += 1;
        continue;
      }
      const { value } = change;
      if (value.messaging_product !== "whatsapp") return null;
      const phoneId =
        isRecord(value.metadata) &&
        typeof value.metadata.phone_number_id === "string" &&
        PHONE_ID.test(value.metadata.phone_number_id)
          ? value.metadata.phone_number_id
          : null;
      const names = new Map<string, string>();
      if (Array.isArray(value.contacts)) {
        for (const contact of value.contacts) {
          if (
            isRecord(contact) &&
            typeof contact.wa_id === "string" &&
            isRecord(contact.profile) &&
            typeof contact.profile.name === "string"
          ) {
            names.set(
              contact.wa_id,
              contact.profile.name.replace(CONTROL, "").trim().slice(0, WHATSAPP_LIMITS.name),
            );
          }
        }
      }
      if (Array.isArray(value.statuses)) {
        for (const item of value.statuses) {
          const status = deliveryStatus(item);
          if (status && statuses.length < WHATSAPP_LIMITS.messages) statuses.push(status);
          else ignored += 1;
        }
      }
      if (value.messages === undefined) continue;
      if (!Array.isArray(value.messages)) return null;
      for (const message of value.messages) {
        if (!isRecord(message)) return null;
        if (message.type !== "text") {
          ignored += 1;
          continue;
        }
        const { id, from, text } = message;
        const body =
          isRecord(text) && typeof text.body === "string"
            ? text.body.replace(CONTROL, "").trim()
            : "";
        if (
          typeof id !== "string" ||
          !MESSAGE_ID.test(id) ||
          typeof from !== "string" ||
          !/^\d{5,20}$/.test(from) ||
          body === "" ||
          body.length > WHATSAPP_LIMITS.text
        )
          return null;
        const displayName = names.get(from);
        events.push({
          provider: "whatsapp",
          externalEventId: id,
          externalThreadId: from,
          sender: {
            kind: "whatsapp",
            providerScopedId: from,
            ...(displayName ? { displayName } : {}),
          },
          receivedAt,
          ...(sentAt(message.timestamp) ? { sentAt: sentAt(message.timestamp) as string } : {}),
          content: { type: "text", text: body },
          businessPhoneNumberId: phoneId,
        });
        if (events.length > WHATSAPP_LIMITS.messages) return null;
      }
    }
  }
  return { events, statuses, ignored };
}
