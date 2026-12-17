// Server-side MakaPay API client. Credentials and merchant routing are supplied by the caller;
// the adapter never logs provider bodies or credentials and only returns hosted URLs on MakaPay.
export type MakaPayRequest = {
  merchant: string;
  chainId: string;
  token: string;
  amount: string;
  orderId: string;
  description: string;
};

export type MakaPayError =
  "not_configured" | "invalid_request" | "provider_unavailable" | "invalid_response";
export type MakaPayResult = { ok: true; url: string } | { ok: false; error: MakaPayError };
export type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,8})?$/;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const ORDER_ID = /^[A-Za-z0-9_-]{8,120}$/;
const HOSTED_CHECKOUT = "app.makapay.io";

export function validMakaPayRequest(input: MakaPayRequest): boolean {
  return (
    ADDRESS.test(input.merchant) &&
    /^\d{1,12}$/.test(input.chainId) &&
    (ADDRESS.test(input.token) || input.token === "native") &&
    AMOUNT.test(input.amount) &&
    Number(input.amount) > 0 &&
    ORDER_ID.test(input.orderId) &&
    input.description.trim().length > 0 &&
    input.description.length <= 160
  );
}

export async function createMakaPayPayment(
  fetcher: Fetcher,
  apiKey: string | undefined,
  input: MakaPayRequest,
): Promise<MakaPayResult> {
  if (!apiKey?.trim()) return { ok: false, error: "not_configured" };
  if (!validMakaPayRequest(input)) return { ok: false, error: "invalid_request" };
  let response: Response;
  try {
    response = await fetcher("https://app.makapay.io/api/payments", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, error: "provider_unavailable" };
  }
  if (!response.ok) return { ok: false, error: "provider_unavailable" };
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, error: "invalid_response" };
  }
  if (
    typeof body !== "object" ||
    body === null ||
    !("url" in body) ||
    typeof body.url !== "string"
  ) {
    return { ok: false, error: "invalid_response" };
  }
  try {
    const url = new URL(body.url);
    if (
      url.protocol !== "https:" ||
      url.hostname !== HOSTED_CHECKOUT ||
      !url.pathname.startsWith("/pay/")
    ) {
      return { ok: false, error: "invalid_response" };
    }
    return { ok: true, url: url.toString() };
  } catch {
    return { ok: false, error: "invalid_response" };
  }
}
