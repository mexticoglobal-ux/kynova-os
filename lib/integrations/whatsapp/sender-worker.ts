import type { EnvSource } from "@/lib/backend/env";
import { loadConfig } from "@/lib/backend/env";
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import { SupabaseClients } from "@/lib/db/core-clients";
import { claimWhatsappReplies, completeWhatsappReply } from "@/lib/db/whatsapp-outbox";
import type { ClaimedReply, OutboxResult } from "@/lib/contracts/whatsapp-outbox";
import { loadWhatsappCredential } from "./credentials-server";
import { sendApprovedWhatsappText, type WhatsappCloudConfig } from "./send-approved-text";

export type WhatsappSenderDeps = {
  claim(): Promise<ClaimedReply[]>;
  credential(tenantId: string, integrationAccountId: string): Promise<WhatsappCloudConfig | null>;
  send(
    config: WhatsappCloudConfig,
    message: { approval: "approved"; recipient: string; text: string },
  ): Promise<OutboxResult>;
  complete(id: string, claimToken: string, result: OutboxResult): Promise<unknown>;
};

export type WhatsappSenderSummary =
  { disabled: true } | { disabled: false; claimed: number; completed: number };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function approvedText(
  reply: ClaimedReply,
): { approval: "approved"; recipient: string; text: string } | null {
  const text = isRecord(reply.payload.text) ? reply.payload.text.body : null;
  if (
    reply.payload.type !== "text" ||
    typeof reply.payload.to !== "string" ||
    typeof text !== "string"
  )
    return null;
  return { approval: "approved", recipient: reply.payload.to, text };
}

/** Processes only human-approved text. Disabled unless Preview explicitly opts in. */
export async function runWhatsappSender(
  enabled: boolean,
  deps: WhatsappSenderDeps,
): Promise<WhatsappSenderSummary> {
  if (!enabled) return { disabled: true };
  const replies = await deps.claim();
  let completed = 0;
  for (const reply of replies) {
    const message = approvedText(reply);
    let result: OutboxResult;
    if (!message) result = { outcome: "rejected", errorCode: "message_invalid" };
    else {
      let config: WhatsappCloudConfig | null = null;
      let credentialFailed = false;
      try {
        config = await deps.credential(reply.tenantId, reply.integrationAccountId);
      } catch {
        // Credential resolution fails before calling Meta, so retrying is safe.
        result = { outcome: "retry", errorCode: "sender_unavailable" };
        credentialFailed = true;
      }
      if (credentialFailed) {
        // The credential lookup failed; preserve its safe, pre-send retry result.
        result = { outcome: "retry", errorCode: "sender_unavailable" };
      } else if (!config) result = { outcome: "rejected", errorCode: "credential_unavailable" };
      else {
        try {
          result = await deps.send(config, message);
        } catch {
          // Once the provider call begins, a thrown error has an unknown delivery outcome.
          result = { outcome: "unknown", errorCode: "transport_unknown" };
        }
      }
    }
    await deps.complete(reply.id, reply.claimToken, result);
    completed += 1;
  }
  return { disabled: false, claimed: replies.length, completed };
}

export async function runWhatsappSenderFromEnv(env: EnvSource): Promise<WhatsappSenderSummary> {
  if (env.NEX_WHATSAPP_SENDER_ENABLED !== "true") return { disabled: true };
  const secrets = new SecretsManager(new EnvSecretsProvider(env));
  const client = await new SupabaseClients(loadConfig(env), secrets).serviceClient();
  return runWhatsappSender(true, {
    claim: () => claimWhatsappReplies(client, 10, 120),
    credential: (tenantId, accountId) =>
      loadWhatsappCredential(client, secrets, tenantId, accountId),
    send: sendApprovedWhatsappText,
    complete: (id, claimToken, result) => completeWhatsappReply(client, id, claimToken, result),
  });
}
