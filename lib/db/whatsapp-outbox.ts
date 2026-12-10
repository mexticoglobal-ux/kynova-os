import type { SupabaseClient } from "@supabase/supabase-js";
import {
  parseClaimedReplies,
  parseOutboxCompletion,
  type ClaimedReply,
  type DeliveryRecord,
  type DeliveryStatusEvent,
  type OutboxCompletion,
  type OutboxResult,
} from "@/lib/contracts/whatsapp-outbox";
import { BackendError, errorOf } from "./backend";

// The only access to the WhatsApp outbox functions (ADR-0045). SERVER ONLY: the service key can run them and cannot read or write the tables. The local Preview worker calls claim and
// complete only when NEX_WHATSAPP_SENDER_ENABLED is explicitly true; the switch is false by default. The database decides opt-outs, windows, attempts and delivery states.

export async function claimWhatsappReplies(
  client: SupabaseClient,
  limit = 10,
  leaseSeconds = 120,
): Promise<ClaimedReply[]> {
  const { data, error } = await client.rpc("claim_whatsapp_outbox", {
    p_limit: limit,
    p_lease_seconds: leaseSeconds,
  });
  if (error) throw errorOf(error);
  const claimed = parseClaimedReplies(data);
  if (!claimed) throw new BackendError("unavailable");
  return claimed;
}

export async function completeWhatsappReply(
  client: SupabaseClient,
  id: string,
  claimToken: string,
  result: OutboxResult,
): Promise<OutboxCompletion> {
  const { data, error } = await client.rpc("complete_whatsapp_outbox", {
    p_id: id,
    p_claim_token: claimToken,
    p_outcome: result.outcome,
    p_provider_message_id: result.outcome === "accepted" ? result.providerMessageId : null,
    p_error_code: result.outcome === "accepted" ? null : result.errorCode,
  });
  if (error) throw errorOf(error);
  const completion = parseOutboxCompletion(data);
  if (!completion) throw new BackendError("unavailable");
  return completion;
}

/** Call ONLY for a notification whose signature the caller verified. The company comes from the inbound key. */
export async function recordWhatsappDeliveryStatus(
  client: SupabaseClient,
  keyHash: string,
  event: DeliveryStatusEvent,
): Promise<DeliveryRecord> {
  const { data, error } = await client.rpc("record_whatsapp_delivery_status", {
    p_key_hash: keyHash,
    p_provider_message_id: event.providerMessageId,
    p_status: event.status,
    p_error_code: event.errorCode,
  });
  if (error) throw errorOf(error);
  if (data === "applied" || data === "ignored" || data === "unknown" || data === "rejected")
    return data;
  throw new BackendError("unavailable");
}
