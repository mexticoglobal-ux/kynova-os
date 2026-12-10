// The two requests of the WhatsApp webhook as pure handlers over injected dependencies, so they run the same in the route and in unit tests with fake secrets.
//   GET  : Meta's verification challenge (the subscription handshake).
//   POST : a notification. Order matters: configuration, size, SIGNATURE, then payload. Nothing reaches the database before the signature is valid, so a caller who
//          does not hold the app secret can neither store anything nor learn whether an inbound key exists.
// It stores text messages through `ingest` (the database deduplicates per company account and external event) and answers nobody: no reply, no send, no external call.

import { sha256Hex } from "@/lib/backend/crypto";
import type { DeliveryRecord, DeliveryStatusEvent } from "@/lib/contracts/whatsapp-outbox";
import {
  WHATSAPP_LIMITS,
  parseInboundTextEvents,
  validSignature,
  type StoredInbound,
} from "./webhook";

export type IngestStatus = "accepted" | "duplicate" | "rejected";

export type WhatsappDeps = {
  /** verifies the hashed per-company inbound key and verification token; null means storage is unavailable */ verifyAccount: (
    keyHash: string,
    verifyTokenHash: string,
  ) => Promise<boolean | null>;
  /** Meta's app secret, or null when it is not configured */ appSecret: () => Promise<
    string | null
  >;
  /** stores one event for the company that owns the key (sha256 of the key); the database decides */ ingest: (input: {
    keyHash: string;
    externalEventId: string;
    payload: StoredInbound;
  }) => Promise<IngestStatus>;
  /** records what WhatsApp says about a message that was sent for the company of the key; the database only moves states forward */
  recordStatus: (input: { keyHash: string; event: DeliveryStatusEvent }) => Promise<DeliveryRecord>;
  now: () => string;
};

const HEADERS = { "cache-control": "private, no-store" };
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, "content-type": "application/json" },
  });
const KEY = /^[A-Za-z0-9_-]{32,128}$/;

export async function handleWhatsappVerification(
  request: Request,
  deps: WhatsappDeps,
): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const key = params.get("key");
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token");
  const challenge = params.get("hub.challenge");
  if (
    !key ||
    !KEY.test(key) ||
    mode !== "subscribe" ||
    !token ||
    token.length > 256 ||
    !challenge ||
    !/^[A-Za-z0-9_-]{1,256}$/.test(challenge)
  )
    return respond({ error: "forbidden" }, 403);
  let valid: boolean | null;
  try {
    valid = await deps.verifyAccount(await sha256Hex(key), await sha256Hex(token));
  } catch {
    valid = null;
  }
  if (valid === null) return respond({ error: "unavailable" }, 503);
  if (!valid) return respond({ error: "forbidden" }, 403);
  return new Response(challenge, {
    status: 200,
    headers: { ...HEADERS, "content-type": "text/plain; charset=utf-8" },
  });
}

export async function handleWhatsappNotification(
  request: Request,
  deps: WhatsappDeps,
): Promise<Response> {
  const secret = await deps.appSecret().catch(() => null);
  if (!secret) return respond({ error: "not_configured" }, 503);

  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > WHATSAPP_LIMITS.bodyBytes))
    return respond({ error: "too_large" }, 413);
  const raw = await request.text().catch(() => null);
  if (raw === null || new TextEncoder().encode(raw).length > WHATSAPP_LIMITS.bodyBytes)
    return respond({ error: "too_large" }, 413);

  if (!(await validSignature(raw, request.headers.get("x-hub-signature-256"), secret)))
    return respond({ error: "invalid_signature" }, 401);

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return respond({ error: "invalid_payload" }, 400);
  }
  const parsed = parseInboundTextEvents(payload, deps.now());
  if (!parsed) return respond({ error: "invalid_payload" }, 400);
  if (parsed.events.length === 0 && parsed.statuses.length === 0)
    return respond({ accepted: 0, duplicates: 0, ignored: parsed.ignored });

  const key = new URL(request.url).searchParams.get("key");
  if (key === null || !KEY.test(key)) return respond({ error: "rejected" }, 403);
  const keyHash = await sha256Hex(key);

  let accepted = 0;
  let duplicates = 0;
  for (const event of parsed.events) {
    let status: IngestStatus;
    try {
      status = await deps.ingest({
        keyHash,
        externalEventId: event.externalEventId,
        payload: event,
      });
    } catch {
      // Meta retries a failed delivery; the database deduplicates what was already stored
      return respond({ error: "unavailable" }, 503);
    }
    // an unknown key, an inactive account and a wrong provider all answer the same: the sender learns nothing
    if (status === "rejected") return respond({ error: "rejected" }, 403);
    if (status === "accepted") accepted += 1;
    else duplicates += 1;
  }
  // delivery states after the messages: a repeated or older one changes nothing, one of a message that is not ours is ignored
  let applied = 0;
  let ignored = parsed.ignored;
  for (const event of parsed.statuses) {
    let record: DeliveryRecord;
    try {
      record = await deps.recordStatus({ keyHash, event });
    } catch {
      return respond({ error: "unavailable" }, 503);
    }
    if (record === "rejected") return respond({ error: "rejected" }, 403);
    if (record === "applied") applied += 1;
    else ignored += 1;
  }
  return respond({
    accepted,
    duplicates,
    ignored,
    ...(parsed.statuses.length ? { statuses: applied } : {}),
  });
}
