// MakaPay's published integration guide specifies SHA-256(raw body + signing key) in X-Signature.
// Verify the exact raw payload before parsing; never infer an order or tenant from unverified JSON.
export type MakaPayWebhook = {
  event: "payment.completed" | "payment.failed" | "payment.expired";
  paymentId: string;
  orderId: string;
  merchant: string;
  amount: string;
  token: string;
  chainId: string;
  transactionHash: string | null;
  timestamp: number;
};

export type MakaPayWebhookError = "missing_secret" | "invalid_signature" | "invalid_payload";
export type MakaPayWebhookResult =
  { ok: true; event: MakaPayWebhook } | { ok: false; error: MakaPayWebhookError };

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function equalHex(left: string, right: string): boolean {
  if (!/^[a-f\d]{64}$/i.test(left) || !/^[a-f\d]{64}$/i.test(right)) return false;
  let difference = 0;
  for (let index = 0; index < 64; index += 1)
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

async function signatureFor(rawBody: string, signingKey: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(rawBody + signingKey),
  );
  return hex(new Uint8Array(digest));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEvent(value: unknown): MakaPayWebhook | null {
  if (!isRecord(value)) return null;
  const {
    event,
    paymentId,
    orderId,
    merchant,
    amount,
    token,
    chainId,
    transactionHash,
    timestamp,
    status,
  } = value;
  if (event !== "payment.completed" && event !== "payment.failed" && event !== "payment.expired")
    return null;
  if (status !== undefined && status !== event.slice("payment.".length)) return null;
  if (typeof paymentId !== "string" || !/^[A-Za-z0-9_-]{1,200}$/.test(paymentId)) return null;
  if (typeof orderId !== "string" || !/^[A-Za-z0-9_-]{8,120}$/.test(orderId)) return null;
  if (typeof merchant !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(merchant)) return null;
  if (
    typeof amount !== "string" ||
    !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/.test(amount) ||
    Number(amount) <= 0
  )
    return null;
  if (
    typeof token !== "string" ||
    token.length > 100 ||
    !(token === "native" || /^0x[a-fA-F0-9]{40}$/.test(token))
  )
    return null;
  if (
    (typeof chainId !== "number" && typeof chainId !== "string") ||
    !/^\d{1,12}$/.test(String(chainId))
  )
    return null;
  if (
    typeof timestamp !== "number" ||
    !Number.isSafeInteger(timestamp) ||
    timestamp <= 0 ||
    Number.isNaN(new Date(timestamp).getTime())
  )
    return null;
  if (
    transactionHash !== undefined &&
    transactionHash !== null &&
    (typeof transactionHash !== "string" || !/^0x[a-fA-F0-9]{64}$/.test(transactionHash))
  )
    return null;
  return {
    event,
    paymentId,
    orderId,
    merchant,
    amount,
    token,
    chainId: String(chainId),
    transactionHash: typeof transactionHash === "string" ? transactionHash : null,
    timestamp,
  };
}

export async function verifyMakaPayWebhook(
  rawBody: string,
  signatureHeader: string | null,
  signingKey: string | undefined,
): Promise<MakaPayWebhookResult> {
  if (!signingKey?.trim()) return { ok: false, error: "missing_secret" };
  const supplied = signatureHeader?.replace(/^sha256=/i, "").trim() ?? "";
  const expected = await signatureFor(rawBody, signingKey);
  if (!equalHex(supplied, expected)) return { ok: false, error: "invalid_signature" };
  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return { ok: false, error: "invalid_payload" };
  }
  const event = parseEvent(body);
  return event ? { ok: true, event } : { ok: false, error: "invalid_payload" };
}
