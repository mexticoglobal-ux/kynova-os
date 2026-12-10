import type { SupabaseClient } from "@supabase/supabase-js";

export type WhatsappAccountProvision = {
  tenantId: string;
  userId: string;
  accountId: string;
  displayName: string;
  phoneNumberId: string;
  apiVersion: string;
  credentialCt: string;
  inboundKeyHash: string;
  verifyTokenHash: string;
};

/** Atomically stores one verified WhatsApp number and its encrypted credential. Server-only service client. */
export async function provisionWhatsappSenderAccount(
  client: SupabaseClient,
  input: WhatsappAccountProvision,
): Promise<string> {
  const { data, error } = await client.rpc("provision_whatsapp_sender_account", {
    p_tenant: input.tenantId,
    p_user: input.userId,
    p_account_id: input.accountId,
    p_display_name: input.displayName,
    p_phone_number_id: input.phoneNumberId,
    p_api_version: input.apiVersion,
    p_credential_ct: input.credentialCt,
    p_inbound_key_hash: input.inboundKeyHash,
    p_webhook_verify_token_hash: input.verifyTokenHash,
  });
  if (error) throw error;
  return data as string;
}

/** Called only by the public Meta verification handshake. Both parameters are SHA-256 hashes. */
export async function verifyWhatsappWebhookAccount(
  client: SupabaseClient,
  inboundKeyHash: string,
  verifyTokenHash: string,
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(inboundKeyHash) || !/^[0-9a-f]{64}$/.test(verifyTokenHash))
    return false;
  const { data, error } = await client.rpc("verify_whatsapp_webhook_token", {
    p_inbound_key_hash: inboundKeyHash,
    p_verify_token_hash: verifyTokenHash,
  });
  if (error) throw error;
  return data === true;
}
