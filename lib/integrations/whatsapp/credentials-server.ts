// Server-only storage for one company's WhatsApp Cloud API credential. Plaintext exists only in this function's
// call frame; Postgres receives an AES-GCM envelope bound to tenant and integration account.
import type { SupabaseClient } from "@supabase/supabase-js";
import { decrypt, encrypt } from "@/lib/backend/crypto";
import type { SecretsManager } from "@/lib/backend/secrets";
import { isUuid } from "@/lib/contracts/tenancy";
import type { VerifiedWhatsappCloudConfig, WhatsappCloudConfig } from "./send-approved-text";

const ENCRYPTION_KEY = "KYNOVA_ENCRYPTION_KEY";
const PURPOSE = "cifrar credencial saliente de WhatsApp por empresa";
const API_VERSION = /^v\d+\.\d+$/;
const PHONE_NUMBER_ID = /^\d{5,32}$/;
const ACCESS_TOKEN = /^[^\s\u0000-\u001f\u007f]{20,4096}$/;

type StoredCredential = { phoneNumberId: string; apiVersion: string; credentialCt: string };
type CredentialIdentity = { tenantId: string; integrationAccountId: string; userId: string };

const aad = (tenantId: string, accountId: string) => `${tenantId}:whatsapp:${accountId}`;

function parseStoredCredential(value: unknown): StoredCredential | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.phoneNumberId !== "string" ||
    !PHONE_NUMBER_ID.test(record.phoneNumberId) ||
    typeof record.apiVersion !== "string" ||
    !API_VERSION.test(record.apiVersion) ||
    typeof record.credentialCt !== "string" ||
    !/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(record.credentialCt) ||
    record.credentialCt.length > 12_000
  )
    return null;
  return {
    phoneNumberId: record.phoneNumberId,
    apiVersion: record.apiVersion,
    credentialCt: record.credentialCt,
  };
}

function validateIdentity(identity: CredentialIdentity): boolean {
  return (
    isUuid(identity.tenantId) && isUuid(identity.integrationAccountId) && isUuid(identity.userId)
  );
}

/** Save only a token already verified by the server against Meta. No credential value is returned. */
export async function saveVerifiedWhatsappCredential(
  client: SupabaseClient,
  secrets: SecretsManager,
  identity: CredentialIdentity,
  config: VerifiedWhatsappCloudConfig,
): Promise<boolean> {
  if (
    !validateIdentity(identity) ||
    !PHONE_NUMBER_ID.test(config.phoneNumberId) ||
    !API_VERSION.test(config.apiVersion) ||
    !ACCESS_TOKEN.test(config.accessToken)
  )
    return false;

  const envelope = await secrets.use(ENCRYPTION_KEY, PURPOSE, (key) =>
    encrypt(config.accessToken, key, aad(identity.tenantId, identity.integrationAccountId)),
  );
  const { data, error } = await client.rpc("save_whatsapp_sender_credential", {
    p_tenant: identity.tenantId,
    p_integration_account: identity.integrationAccountId,
    p_user: identity.userId,
    p_phone_number_id: config.phoneNumberId,
    p_api_version: config.apiVersion,
    p_credential_ct: envelope,
  });
  if (error) throw error;
  return data === true;
}

/** Resolve one account's credential from the server-only RPC and decrypt it under tenant/account AAD. */
export async function loadWhatsappCredential(
  client: SupabaseClient,
  secrets: SecretsManager,
  tenantId: string,
  integrationAccountId: string,
): Promise<WhatsappCloudConfig | null> {
  if (!isUuid(tenantId) || !isUuid(integrationAccountId)) return null;
  const { data, error } = await client.rpc("get_whatsapp_sender_credential", {
    p_tenant: tenantId,
    p_integration_account: integrationAccountId,
  });
  if (error) throw error;
  const stored = parseStoredCredential(data);
  if (!stored) return null;
  const accessToken = await secrets.use(
    ENCRYPTION_KEY,
    "descifrar credencial saliente de WhatsApp por empresa",
    (key) => decrypt(stored.credentialCt, key, aad(tenantId, integrationAccountId)),
  );
  if (!ACCESS_TOKEN.test(accessToken)) return null;
  return { accessToken, apiVersion: stored.apiVersion, phoneNumberId: stored.phoneNumberId };
}

/** Revoke and wipe an account credential; authority is checked again in the database. */
export async function revokeWhatsappCredential(
  client: SupabaseClient,
  identity: CredentialIdentity,
): Promise<boolean> {
  if (!validateIdentity(identity)) return false;
  const { data, error } = await client.rpc("revoke_whatsapp_sender_credential", {
    p_tenant: identity.tenantId,
    p_integration_account: identity.integrationAccountId,
    p_user: identity.userId,
  });
  if (error) throw error;
  return data === true;
}
