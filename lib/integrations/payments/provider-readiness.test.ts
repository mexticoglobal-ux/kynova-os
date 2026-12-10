import { describe, expect, it } from "vitest";
import { membershipProviderReadinessFromEnv } from "./server";

describe("membershipProviderReadinessFromEnv", () => {
  it("shows missing setup by name only and never exposes secret values", () => {
    const result = membershipProviderReadinessFromEnv({});
    expect(result.paypal.checkout).toMatchObject({ enabled: false, mode: "not_configured" });
    expect(result.paypal.checkout.missing).toEqual(
      expect.arrayContaining([
        "KYNOVA_MEMBERSHIP_PROVIDERS",
        "PAYPAL_CLIENT_ID",
        "PAYPAL_CLIENT_SECRET",
        "PAYPAL_ENVIRONMENT",
        "KYNOVA_PUBLIC_BASE_URL",
      ]),
    );
    expect(
      Object.values(result.paypal)
        .flatMap((item) => item.missing)
        .every((name) => /^[A-Z0-9_]+$/.test(name)),
    ).toBe(true);
    expect(result.makapay.checkout.mode).toBe("not_applicable");
  });

  it("distinguishes PayPal checkout credentials from webhook verification setup", () => {
    const result = membershipProviderReadinessFromEnv({
      KYNOVA_MEMBERSHIP_PROVIDERS: "paypal",
      PAYPAL_CLIENT_ID: "sandbox-id-value",
      PAYPAL_CLIENT_SECRET: "sandbox-secret-value",
      PAYPAL_ENVIRONMENT: "sandbox",
      KYNOVA_PUBLIC_BASE_URL: "https://kynova.example",
    });
    expect(result.paypal.checkout).toEqual({ enabled: true, missing: [], mode: "sandbox" });
    expect(result.paypal.webhook).toMatchObject({
      enabled: false,
      mode: "sandbox",
      missing: ["PAYPAL_WEBHOOK_ID"],
    });
    expect(JSON.stringify(result)).not.toContain("sandbox-secret-value");
  });

  it("rejects an insecure public PayPal return URL outside local Sandbox", () => {
    const result = membershipProviderReadinessFromEnv({
      KYNOVA_MEMBERSHIP_PROVIDERS: "paypal",
      PAYPAL_CLIENT_ID: "id",
      PAYPAL_CLIENT_SECRET: "secret",
      PAYPAL_WEBHOOK_ID: "webhook",
      PAYPAL_ENVIRONMENT: "live",
      KYNOVA_PUBLIC_BASE_URL: "http://kynova.example",
    });
    expect(result.paypal.checkout).toMatchObject({
      enabled: false,
      missing: ["KYNOVA_PUBLIC_BASE_URL"],
    });
    expect(result.paypal.webhook.enabled).toBe(true);
  });
});
