// Wires the WhatsApp webhook to the server's environment (ADR-0024, same shape as ADR-0038): the verification token and Meta's app secret come only through the Secrets Manager, by
// name and only for the moment they are used, and the database through the SERVER client. A missing name is never replaced by a simulated answer: the webhook answers 503.

import { loadConfig, type EnvSource } from "@/lib/backend/env";
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import { SupabaseClients } from "@/lib/db/core-clients";
import { ingestInboundEvent } from "@/lib/db/inbound-events";
import { recordWhatsappDeliveryStatus } from "@/lib/db/whatsapp-outbox";
import { verifyWhatsappWebhookAccount } from "@/lib/db/whatsapp-accounts";
import type { WhatsappDeps } from "./handler";

// The names this webhook may read. They are NOT in the Backend Core's ENV_SPEC on purpose (its secret list is fixed by a test): adding them there is a separate decision.
export const WHATSAPP_SECRET_NAMES = ["META_APP_SECRET", "SUPABASE_SERVICE_ROLE_KEY"] as const;

/** The names this environment lacks, for a screen to show. Names only: a value is never read here. */
export function whatsappSetup(vars: EnvSource): { configured: boolean; missing: string[] } {
  const secrets = new SecretsManager(new EnvSecretsProvider(vars, WHATSAPP_SECRET_NAMES));
  const missing = WHATSAPP_SECRET_NAMES.filter((name) => !secrets.has(name));
  return { configured: missing.length === 0, missing };
}

export function whatsappDepsFromEnv(vars: EnvSource): WhatsappDeps {
  const secrets = new SecretsManager(new EnvSecretsProvider(vars, WHATSAPP_SECRET_NAMES));
  const clients = new SupabaseClients(loadConfig(vars), secrets);
  const read = (name: string, purpose: string): Promise<string | null> =>
    secrets.has(name) ? secrets.use(name, purpose, (value) => value) : Promise.resolve(null);
  return {
    verifyAccount: async (keyHash, verifyTokenHash) =>
      verifyWhatsappWebhookAccount(await clients.serviceClient(), keyHash, verifyTokenHash),
    appSecret: () => read("META_APP_SECRET", "WhatsApp: firma de la notificación"),
    ingest: async ({ keyHash, externalEventId, payload }) =>
      ingestInboundEvent(await clients.serviceClient(), {
        keyHash,
        provider: "whatsapp",
        externalEventId,
        payload,
      }),
    recordStatus: async ({ keyHash, event }) =>
      recordWhatsappDeliveryStatus(await clients.serviceClient(), keyHash, event),
    now: () => new Date().toISOString(),
  };
}
