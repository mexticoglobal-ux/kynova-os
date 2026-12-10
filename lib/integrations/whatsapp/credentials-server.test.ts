import { describe, expect, it, vi } from "vitest";
import { decrypt, generateEncryptionKey } from "@/lib/backend/crypto";
import { MemorySecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  loadWhatsappCredential,
  revokeWhatsappCredential,
  saveVerifiedWhatsappCredential,
} from "./credentials-server";
import { verifyWhatsappCloudConfig } from "./send-approved-text";

const TENANT = "70000000-0000-4000-8000-0000000000b1";
const ACCOUNT = "70000000-0000-4000-8000-0000000000c1";
const USER = "70000000-0000-4000-8000-000000000001";
const TOKEN = `fake-meta-token-${"x".repeat(32)}`;
const config = { accessToken: TOKEN, apiVersion: "v99.0", phoneNumberId: "123456789012345" };
const manager = (key = generateEncryptionKey()) =>
  new SecretsManager(new MemorySecretsProvider({ KYNOVA_ENCRYPTION_KEY: key }));
const rpcClient = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as SupabaseClient;

describe("per-company WhatsApp credential storage", () => {
  it("encrypts before persistence and loads only the matching account's token", async () => {
    const key = generateEncryptionKey();
    const secrets = manager(key);
    let saved: Record<string, unknown> | undefined;
    const rpc = vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "save_whatsapp_sender_credential") {
        saved = args;
        return { data: true, error: null };
      }
      if (name === "get_whatsapp_sender_credential") {
        return {
          data: {
            phoneNumberId: "123456789012345",
            apiVersion: "v99.0",
            credentialCt: saved?.p_credential_ct,
          },
          error: null,
        };
      }
      throw new Error(`unexpected RPC ${name}`);
    });
    const client = rpcClient(rpc);

    const verified = await verifyWhatsappCloudConfig(config, async () =>
      Response.json({ data: [] }),
    );
    if (!verified.ok) throw new Error("expected a verified test credential");
    await expect(
      saveVerifiedWhatsappCredential(
        client,
        secrets,
        { tenantId: TENANT, integrationAccountId: ACCOUNT, userId: USER },
        verified.config,
      ),
    ).resolves.toBe(true);
    expect(saved?.p_credential_ct).not.toBe(TOKEN);
    expect(saved?.p_tenant).toBe(TENANT);
    expect(
      await decrypt(String(saved?.p_credential_ct), key, `${TENANT}:whatsapp:${ACCOUNT}`),
    ).toBe(TOKEN);
    await expect(loadWhatsappCredential(client, secrets, TENANT, ACCOUNT)).resolves.toEqual(config);
    expect(secrets.accessLog().map((entry) => entry.name)).toEqual([
      "KYNOVA_ENCRYPTION_KEY",
      "KYNOVA_ENCRYPTION_KEY",
    ]);
  });

  it("binds ciphertext to the tenant and refuses malformed inputs without a database write", async () => {
    const key = generateEncryptionKey();
    const secrets = manager(key);
    let credential: Record<string, unknown> | null = null;
    const rpc = vi.fn(async (name: string) => ({
      data: name === "get_whatsapp_sender_credential" ? credential : null,
      error: null,
    }));
    const client = rpcClient(rpc);
    const wrongTenantCiphertext = await import("@/lib/backend/crypto").then(({ encrypt }) =>
      encrypt(TOKEN, key, `${TENANT}:whatsapp:${ACCOUNT}`),
    );
    credential = {
      phoneNumberId: "123456789012345",
      apiVersion: "v99.0",
      credentialCt: wrongTenantCiphertext,
    };
    await expect(
      loadWhatsappCredential(client, secrets, "70000000-0000-4000-8000-0000000000b2", ACCOUNT),
    ).rejects.toThrow();
    const invalidToken = await verifyWhatsappCloudConfig(
      { ...config, accessToken: "short" },
      async () => Response.json({ data: [] }),
    );
    const invalidPhone = await verifyWhatsappCloudConfig(
      { ...config, phoneNumberId: "not-an-id" },
      async () => Response.json({ data: [] }),
    );
    expect(invalidToken.ok).toBe(false);
    expect(invalidPhone.ok).toBe(false);
    expect(
      rpc.mock.calls.filter(([name]) => name === "save_whatsapp_sender_credential"),
    ).toHaveLength(0);
  });

  it("returns null for malformed database credentials and supports server-side revocation", async () => {
    const secrets = manager();
    const rpc = vi.fn(async (name: string) => {
      if (name === "get_whatsapp_sender_credential")
        return {
          data: { phoneNumberId: "123", apiVersion: "bad", credentialCt: "plain-token" },
          error: null,
        };
      return { data: true, error: null };
    });
    const client = rpcClient(rpc);
    await expect(loadWhatsappCredential(client, secrets, TENANT, ACCOUNT)).resolves.toBeNull();
    await expect(
      revokeWhatsappCredential(client, {
        tenantId: TENANT,
        integrationAccountId: ACCOUNT,
        userId: USER,
      }),
    ).resolves.toBe(true);
    expect(rpc).toHaveBeenLastCalledWith("revoke_whatsapp_sender_credential", {
      p_tenant: TENANT,
      p_integration_account: ACCOUNT,
      p_user: USER,
    });
  });

  it("does not hide storage errors", async () => {
    const client = rpcClient(
      vi.fn(async () => ({ data: null, error: new Error("database unavailable") })),
    );
    await expect(loadWhatsappCredential(client, manager(), TENANT, ACCOUNT)).rejects.toThrow(
      "database unavailable",
    );
  });
});
