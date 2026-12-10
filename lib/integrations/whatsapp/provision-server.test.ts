import { beforeEach, describe, expect, it, vi } from "vitest";
import { decrypt, generateEncryptionKey } from "@/lib/backend/crypto";

const { provision } = vi.hoisted(() => ({ provision: vi.fn() }));
vi.mock("@/lib/db/whatsapp-accounts", () => ({ provisionWhatsappSenderAccount: provision }));
vi.mock("@/lib/db/core-clients", () => ({
  SupabaseClients: class {
    async serviceClient() {
      return {};
    }
  },
}));

import { provisionWhatsappAccount } from "./provision-server";

const accessToken = "fake-meta-access-token-0123456789";
const input = {
  tenantId: "81000000-0000-4000-8000-0000000000b1",
  userId: "81000000-0000-4000-8000-000000000001",
  displayName: "WhatsApp Demo",
  phoneNumberId: "123456789012345",
  apiVersion: "v99.0",
  accessToken,
};
const vars = () => ({
  KYNOVA_PUBLIC_BASE_URL: "https://kynova.example.test",
  META_APP_SECRET: "fake-meta-app-secret",
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_PUBLISHABLE_KEY: "publishable-key-fake",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-fake-long-enough",
  KYNOVA_ENCRYPTION_KEY: generateEncryptionKey(),
});
const okMeta = vi.fn(
  async (_input: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }),
);

beforeEach(() => provision.mockReset().mockResolvedValue(undefined));

describe("WhatsApp provisioning", () => {
  it("verifies with Meta, persists only encrypted credentials and returns fresh webhook values once", async () => {
    const environment = vars();
    const result = await provisionWhatsappAccount(environment, input, okMeta as typeof fetch);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.webhookUrl).toMatch(
      /^https:\/\/kynova\.example\.test\/api\/v1\/inbound\/whatsapp\?key=/,
    );
    expect(result.inboundKey).toHaveLength(43);
    expect(result.verifyToken).toHaveLength(43);
    expect(result.webhookUrl).not.toContain(result.verifyToken);
    expect(provision).toHaveBeenCalledOnce();
    const saved = provision.mock.calls[0]?.[1];
    expect(saved.tenantId).toBe(input.tenantId);
    expect(saved.credentialCt).not.toContain(accessToken);
    const encryptionKey = environment.KYNOVA_ENCRYPTION_KEY;
    expect(encryptionKey).toBeDefined();
    expect(
      await decrypt(
        saved.credentialCt,
        encryptionKey ?? "",
        `${input.tenantId}:whatsapp:${saved.accountId}`,
      ),
    ).toBe(accessToken);
    expect(saved.inboundKeyHash).not.toContain(result.inboundKey);
    expect(saved.verifyTokenHash).not.toContain(result.verifyToken);
    expect(okMeta).toHaveBeenCalledOnce();
    expect(okMeta.mock.calls[0]?.[1]?.headers).toMatchObject({
      authorization: `Bearer ${accessToken}`,
    });
  });

  it("does not store a rejected token or call Meta when public webhook setup is missing", async () => {
    const rejected = await provisionWhatsappAccount(
      vars(),
      input,
      vi.fn(async () => new Response("{}", { status: 401 })) as typeof fetch,
    );
    expect(rejected).toEqual({ ok: false, reason: "provider_rejected" });
    expect(provision).not.toHaveBeenCalled();
    const fetcher = vi.fn();
    expect(
      await provisionWhatsappAccount(
        { ...vars(), KYNOVA_PUBLIC_BASE_URL: undefined },
        input,
        fetcher as typeof fetch,
      ),
    ).toEqual({ ok: false, reason: "not_configured" });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
