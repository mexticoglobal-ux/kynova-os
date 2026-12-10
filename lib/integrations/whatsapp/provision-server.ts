import { encrypt, randomToken, sha256Hex } from "@/lib/backend/crypto";
import { loadConfig } from "@/lib/backend/env";
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import { SupabaseClients } from "@/lib/db/core-clients";
import { provisionWhatsappSenderAccount } from "@/lib/db/whatsapp-accounts";
import { verifyWhatsappCloudConfig } from "./send-approved-text";

const ENCRYPTION_KEY = "KYNOVA_ENCRYPTION_KEY";
const aad = (tenantId: string, accountId: string) => `${tenantId}:whatsapp:${accountId}`;
const API_VERSION = /^v\d+\.\d+$/;
const PHONE_NUMBER_ID = /^\d{5,32}$/;
const ACCESS_TOKEN = /^[^\s\u0000-\u001f\u007f]{20,4096}$/;

export type WhatsappSetupInput = {
  tenantId: string;
  userId: string;
  displayName: string;
  phoneNumberId: string;
  apiVersion: string;
  accessToken: string;
};
export type WhatsappSetupResult =
  | { ok: true; webhookUrl: string; inboundKey: string; verifyToken: string }
  | {
      ok: false;
      reason:
        | "configuration_invalid"
        | "provider_rejected"
        | "provider_unavailable"
        | "provider_response_invalid"
        | "not_configured"
        | "already_connected";
    };

/** Verifies a Meta token, encrypts it with tenant/account-bound AAD, then stores it atomically. Returns webhook keys once. */
export async function provisionWhatsappAccount(
  vars: Record<string, string | undefined>,
  input: WhatsappSetupInput,
  fetcher: typeof fetch = fetch,
): Promise<WhatsappSetupResult> {
  const base = vars.KYNOVA_PUBLIC_BASE_URL?.trim();
  if (
    !base ||
    !/^https:\/\/[^\s]+$/.test(base) ||
    !vars.META_APP_SECRET?.trim() ||
    !vars.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    !vars.SUPABASE_URL?.trim() ||
    !vars.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    !/^[A-Za-z0-9+/]{43}=$/.test(vars.KYNOVA_ENCRYPTION_KEY?.trim() ?? "")
  )
    return { ok: false, reason: "not_configured" };
  if (
    !input.tenantId ||
    !input.userId ||
    input.displayName.trim().length < 1 ||
    input.displayName.trim().length > 120 ||
    !PHONE_NUMBER_ID.test(input.phoneNumberId) ||
    !API_VERSION.test(input.apiVersion) ||
    !ACCESS_TOKEN.test(input.accessToken)
  )
    return { ok: false, reason: "configuration_invalid" };

  const checked = await verifyWhatsappCloudConfig(
    {
      accessToken: input.accessToken,
      apiVersion: input.apiVersion,
      phoneNumberId: input.phoneNumberId,
    },
    fetcher,
  );
  if (!checked.ok) return { ok: false, reason: checked.reason };

  const secrets = new SecretsManager(new EnvSecretsProvider(vars));
  const clients = new SupabaseClients(loadConfig(vars), secrets);
  const accountId = crypto.randomUUID();
  const inboundKey = randomToken(32);
  const verifyToken = randomToken(32);
  const credentialCt = await secrets.use(
    ENCRYPTION_KEY,
    "cifrar credencial WhatsApp por empresa",
    (key) => encrypt(input.accessToken, key, aad(input.tenantId, accountId)),
  );
  try {
    await provisionWhatsappSenderAccount(await clients.serviceClient(), {
      tenantId: input.tenantId,
      userId: input.userId,
      accountId,
      displayName: input.displayName.trim(),
      phoneNumberId: checked.config.phoneNumberId,
      apiVersion: checked.config.apiVersion,
      credentialCt,
      inboundKeyHash: await sha256Hex(inboundKey),
      verifyTokenHash: await sha256Hex(verifyToken),
    });
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "23505"
    )
      return { ok: false, reason: "already_connected" };
    throw error;
  }

  const callback = new URL("/api/v1/inbound/whatsapp", base);
  callback.searchParams.set("key", inboundKey);
  return { ok: true, webhookUrl: callback.toString(), inboundKey, verifyToken };
}
