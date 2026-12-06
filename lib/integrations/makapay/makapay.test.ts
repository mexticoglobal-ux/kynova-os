import { describe, expect, it, vi } from "vitest";
import { createMakaPayPayment, type MakaPayRequest } from "./api";
import { verifyMakaPayWebhook } from "./webhook";
import { createMakaPayPaymentFromEnv, makaPaySetup } from "./server";

const request: MakaPayRequest = {
  merchant: "0x742d35Cc6634C0532925a3b844Bc9e7595f8fE00",
  chainId: "137",
  token: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
  amount: "249.00",
  orderId: "order_12345678",
  description: "KYNOVA Starter mensual",
};

async function signature(body: string, key: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body + key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("MakaPay API adapter", () => {
  it("creates a hosted checkout link without exposing the provider response", async () => {
    const fetcher = vi.fn(async () => Response.json({ url: "https://app.makapay.io/pay/abc" }));
    const result = await createMakaPayPayment(fetcher, "test-key", request);
    expect(result).toEqual({ ok: true, url: "https://app.makapay.io/pay/abc" });
    expect(fetcher).toHaveBeenCalledWith(
      "https://app.makapay.io/api/payments",
      expect.objectContaining({ method: "POST" }),
    );
    expect(JSON.stringify(result)).not.toContain("test-key");
  });

  it("refuses a missing key, malformed amount, and a checkout URL outside MakaPay", async () => {
    const fetcher = vi.fn(async () => Response.json({ url: "https://evil.example/pay/abc" }));
    await expect(createMakaPayPayment(fetcher, undefined, request)).resolves.toEqual({
      ok: false,
      error: "not_configured",
    });
    await expect(
      createMakaPayPayment(fetcher, "key", { ...request, amount: "2.49e2" }),
    ).resolves.toEqual({ ok: false, error: "invalid_request" });
    await expect(createMakaPayPayment(fetcher, "key", request)).resolves.toEqual({
      ok: false,
      error: "invalid_response",
    });
  });

  it("maps network and provider errors to safe codes", async () => {
    await expect(
      createMakaPayPayment(
        async () => {
          throw new Error("secret body");
        },
        "key",
        request,
      ),
    ).resolves.toEqual({ ok: false, error: "provider_unavailable" });
    await expect(
      createMakaPayPayment(async () => new Response("private", { status: 500 }), "key", request),
    ).resolves.toEqual({ ok: false, error: "provider_unavailable" });
  });
});

describe("MakaPay server configuration", () => {
  it("reports missing configuration by name only and never calls the provider", async () => {
    const fetcher = vi.fn();
    expect(makaPaySetup({})).toMatchObject({
      configured: false,
      missing: expect.arrayContaining([
        "MAKAPAY_API_KEY",
        "MAKAPAY_WEBHOOK_SIGNING_KEY",
        "MAKAPAY_MERCHANT_ADDRESS",
      ]),
    });
    await expect(
      createMakaPayPaymentFromEnv(
        {},
        { amount: "249.00", orderId: "order_12345678", description: "Starter" },
        fetcher,
      ),
    ).resolves.toEqual({ ok: false, error: "not_configured" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("MakaPay webhook verifier", () => {
  const good = {
    event: "payment.completed",
    paymentId: "payment_001",
    orderId: "order_12345678",
    merchant: request.merchant,
    amount: "249.00",
    token: request.token,
    chainId: 137,
    transactionHash: `0x${"a".repeat(64)}`,
    timestamp: 1_704_067_200_000,
    status: "completed",
  };

  it("accepts a valid signed event only after checking the raw body", async () => {
    const raw = JSON.stringify(good);
    const result = await verifyMakaPayWebhook(
      raw,
      await signature(raw, "signing-secret"),
      "signing-secret",
    );
    expect(result.ok).toBe(true);
    if (result.ok)
      expect(result.event).toMatchObject({
        event: "payment.completed",
        paymentId: "payment_001",
        amount: "249.00",
        chainId: "137",
      });
  });

  it("rejects missing/bad signatures and a payload tampered after signing", async () => {
    const raw = JSON.stringify(good);
    expect(await verifyMakaPayWebhook(raw, null, "signing-secret")).toEqual({
      ok: false,
      error: "invalid_signature",
    });
    expect(
      await verifyMakaPayWebhook(raw, await signature(raw, "other-secret"), "signing-secret"),
    ).toEqual({ ok: false, error: "invalid_signature" });
    expect(
      await verifyMakaPayWebhook(
        raw.replace("249.00", "599.00"),
        await signature(raw, "signing-secret"),
        "signing-secret",
      ),
    ).toEqual({ ok: false, error: "invalid_signature" });
    expect(
      await verifyMakaPayWebhook(raw, await signature(raw, "signing-secret"), undefined),
    ).toEqual({ ok: false, error: "missing_secret" });
  });

  it("rejects malformed or unsupported events, even with a valid signature", async () => {
    for (const value of [
      { ...good, event: "account.updated" },
      { ...good, amount: "249 USD" },
      { ...good, merchant: "0x123" },
      { ...good, status: "failed" },
    ]) {
      const raw = JSON.stringify(value);
      expect(
        await verifyMakaPayWebhook(raw, await signature(raw, "signing-secret"), "signing-secret"),
      ).toEqual({ ok: false, error: "invalid_payload" });
    }
  });
});
