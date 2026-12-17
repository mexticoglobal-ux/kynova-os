import type { SupabaseClient } from "@supabase/supabase-js";
import { BackendError, errorOf } from "./backend";

// Inbound events (migration 20261106000400_business_functions.sql, `ingest_inbound_event`): the only access to the function. It is SERVER ONLY (the service key can run exactly this
// and a maintenance function, and cannot read or write a table). The database resolves the company from the hash of the inbound key, never from the sender, deduplicates per account and
// external event, and answers an unknown key exactly like a rejected one.

export type IngestStatus = "accepted" | "duplicate" | "rejected";

/** `signatureValid` is true only because the caller verified the provider's signature BEFORE calling: this file never decides that. */
export async function ingestInboundEvent(
  client: SupabaseClient,
  input: { keyHash: string; provider: string; externalEventId: string; payload: unknown },
): Promise<IngestStatus> {
  const { data, error } = await client.rpc("ingest_inbound_event", {
    p_key_hash: input.keyHash,
    p_provider: input.provider,
    p_external_event_id: input.externalEventId,
    p_signature_valid: true,
    p_payload: input.payload,
  });
  if (error) throw errorOf(error);
  const status = (data as { status?: unknown } | null)?.status;
  if (status === "accepted" || status === "duplicate" || status === "rejected") return status;
  throw new BackendError("unavailable");
}
