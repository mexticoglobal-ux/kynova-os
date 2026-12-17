import { describe, expect, it, vi } from "vitest";
import {
  sendApprovedWhatsappText,
  verifyWhatsappCloudConfig,
  type WhatsappCloudConfig,
} from "./send-approved-text";

const config: WhatsappCloudConfig = {
  accessToken: "fake-access-token-for-unit-tests-000000000000",
  apiVersion: "v27.0",
  phoneNumberId: "123456789012345",
};
const message = { approval: "approved" as const, recipient: "50672409291", text: "Hola, soy NEX." };
const accepted = (id = "wamid.ABCDE12345") =>
  new Response(JSON.stringify({ messages: [{ id }] }), { status: 200 });

describe("verifyWhatsappCloudConfig", () => {
  it("checks access to the selected number's business profile before marking the config verified", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: [] }));
    const result = await verifyWhatsappCloudConfig(config, fetcher);

    expect(result.ok).toBe(true);
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v27.0/123456789012345/whatsapp_business_profile");
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${config.accessToken}`);
  });

  it("does not call the provider for invalid config and does not store rejected or unverifiable credentials", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: [] }));
    expect(await verifyWhatsappCloudConfig({ ...config, apiVersion: "latest" }, fetcher)).toEqual({
      ok: false,
      reason: "configuration_invalid",
    });
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      await verifyWhatsappCloudConfig(config, async () => new Response(null, { status: 401 })),
    ).toEqual({
      ok: false,
      reason: "provider_rejected",
    });
    expect(
      await verifyWhatsappCloudConfig(config, async () => new Response(null, { status: 503 })),
    ).toEqual({
      ok: false,
      reason: "provider_unavailable",
    });
    expect(
      await verifyWhatsappCloudConfig(
        config,
        async () => new Response("not json", { status: 200 }),
      ),
    ).toEqual({
      ok: false,
      reason: "provider_response_invalid",
    });
  });
});

describe("sendApprovedWhatsappText", () => {
  it("sends the approved text to the fixed Graph API endpoint and returns only its message id", async () => {
    const fetcher = vi.fn(async () => accepted());
    const result = await sendApprovedWhatsappText(config, message, fetcher);

    expect(result).toEqual({ outcome: "accepted", providerMessageId: "wamid.ABCDE12345" });
    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v27.0/123456789012345/messages");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${config.accessToken}`);
    expect(JSON.parse(String(init.body))).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.recipient,
      type: "text",
      text: { preview_url: false, body: message.text },
    });
  });

  it("does not send a reply without explicit approval", async () => {
    const fetcher = vi.fn(async () => accepted());
    const result = await sendApprovedWhatsappText(
      config,
      { ...message, approval: "pending" } as never,
      fetcher,
    );
    expect(result).toEqual({ outcome: "rejected", errorCode: "approval_required" });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects invalid configuration, recipient, blank text, and oversized text before fetch", async () => {
    const fetcher = vi.fn(async () => accepted());
    const cases = [
      [{ ...config, apiVersion: "latest" }, message],
      [{ ...config, phoneNumberId: "https://attacker.example" }, message],
      [config, { ...message, recipient: "+1 (555) 123-4567" }],
      [config, { ...message, text: "  " }],
      [config, { ...message, text: "x".repeat(4097) }],
    ] as const;
    for (const [candidateConfig, candidateMessage] of cases) {
      const expectedCode = candidateConfig === config ? "message_invalid" : "configuration_invalid";
      expect(await sendApprovedWhatsappText(candidateConfig, candidateMessage, fetcher)).toEqual({
        outcome: "rejected",
        errorCode: expectedCode,
      });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("maps throttling to retry and ambiguous transport or 5xx responses to no automatic retry", async () => {
    const throttled = vi.fn(async () => new Response("private provider details", { status: 429 }));
    const unavailable = vi.fn(
      async () => new Response("private provider details", { status: 503 }),
    );
    const networkFailure = vi.fn(async () => {
      throw new Error("token and customer text must not escape");
    });

    expect(await sendApprovedWhatsappText(config, message, throttled)).toEqual({
      outcome: "retry",
      errorCode: "rate_limited",
    });
    expect(await sendApprovedWhatsappText(config, message, unavailable)).toEqual({
      outcome: "unknown",
      errorCode: "provider_unavailable",
    });
    expect(await sendApprovedWhatsappText(config, message, networkFailure)).toEqual({
      outcome: "unknown",
      errorCode: "transport_unknown",
    });
  });

  it("sanitizes provider rejections and treats malformed 2xx results as ambiguous", async () => {
    const rejectedResponse = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: "private token and message" } }), {
          status: 400,
        }),
    );
    const malformedSuccess = vi.fn(
      async () =>
        new Response(JSON.stringify({ messages: [{ id: "not-a-provider-id" }] }), { status: 200 }),
    );

    expect(await sendApprovedWhatsappText(config, message, rejectedResponse)).toEqual({
      outcome: "rejected",
      errorCode: "provider_rejected",
    });
    expect(await sendApprovedWhatsappText(config, message, malformedSuccess)).toEqual({
      outcome: "unknown",
      errorCode: "provider_response_invalid",
    });
  });
});
