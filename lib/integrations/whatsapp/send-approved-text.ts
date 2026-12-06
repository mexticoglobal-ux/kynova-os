import type { OutboxResult } from "@/lib/contracts/whatsapp-outbox";

const GRAPH_ORIGIN = "https://graph.facebook.com";
const MAX_TEXT_LENGTH = 4096;
const TIMEOUT_MS = 15_000;

export type ApprovedWhatsappText = {
  approval: "approved";
  recipient: string;
  text: string;
};

export type WhatsappCloudConfig = {
  accessToken: string;
  apiVersion: string;
  phoneNumberId: string;
};

const verifiedConfigBrand: unique symbol = Symbol("verified-whatsapp-cloud-config");
export type VerifiedWhatsappCloudConfig = WhatsappCloudConfig & { [verifiedConfigBrand]: true };

export type WhatsappCredentialVerification =
  | { ok: true; config: VerifiedWhatsappCloudConfig }
  | {
      ok: false;
      reason:
        | "configuration_invalid"
        | "provider_rejected"
        | "provider_unavailable"
        | "provider_response_invalid";
    };

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

const rejected = (errorCode: string): OutboxResult => ({ outcome: "rejected", errorCode });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function validConfig(config: WhatsappCloudConfig): boolean {
  return (
    config.accessToken.trim().length >= 20 &&
    /^v\d+\.\d+$/.test(config.apiVersion) &&
    /^\d{5,32}$/.test(config.phoneNumberId)
  );
}

/** Check that a credential can read the configured number's profile before allowing it to be stored. */
export async function verifyWhatsappCloudConfig(
  config: WhatsappCloudConfig,
  fetcher: Fetcher = fetch,
): Promise<WhatsappCredentialVerification> {
  if (!validConfig(config)) return { ok: false, reason: "configuration_invalid" };
  const endpoint = `${GRAPH_ORIGIN}/${config.apiVersion}/${config.phoneNumberId}/whatsapp_business_profile`;
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: "GET",
      headers: { authorization: `Bearer ${config.accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    return { ok: false, reason: "provider_unavailable" };
  }
  if (response.status >= 500 || response.status === 429)
    return { ok: false, reason: "provider_unavailable" };
  if (!response.ok) return { ok: false, reason: "provider_rejected" };
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, reason: "provider_response_invalid" };
  }
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return { ok: false, reason: "provider_response_invalid" };
  }
  return { ok: true, config: { ...config, [verifiedConfigBrand]: true } };
}

/** Sends only an already-approved text reply. The fetcher is injectable so tests never contact Meta. */
export async function sendApprovedWhatsappText(
  config: WhatsappCloudConfig,
  message: ApprovedWhatsappText,
  fetcher: Fetcher = fetch,
): Promise<OutboxResult> {
  if (message.approval !== "approved") return rejected("approval_required");
  if (!validConfig(config)) return rejected("configuration_invalid");

  const recipient = message.recipient.trim();
  const body = message.text.trim();
  if (!/^\d{8,15}$/.test(recipient) || body.length === 0 || body.length > MAX_TEXT_LENGTH) {
    return rejected("message_invalid");
  }

  const endpoint = `${GRAPH_ORIGIN}/${config.apiVersion}/${config.phoneNumberId}/messages`;
  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.accessToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { preview_url: false, body },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
  } catch {
    // A network timeout can happen after Meta accepted the message. Never retry it automatically.
    return { outcome: "unknown", errorCode: "transport_unknown" };
  }

  if (response.status === 429) return { outcome: "retry", errorCode: "rate_limited" };
  if (response.status >= 500) return { outcome: "unknown", errorCode: "provider_unavailable" };
  if (!response.ok) return rejected("provider_rejected");

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { outcome: "unknown", errorCode: "provider_response_invalid" };
  }

  const messages = isRecord(payload) && Array.isArray(payload.messages) ? payload.messages : null;
  const first = messages?.[0];
  const providerMessageId = isRecord(first) && typeof first.id === "string" ? first.id : "";
  if (!/^wamid\.[A-Za-z0-9._-]{4,200}$/.test(providerMessageId)) {
    return { outcome: "unknown", errorCode: "provider_response_invalid" };
  }

  return { outcome: "accepted", providerMessageId };
}
