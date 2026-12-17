// Server-only environment wiring. The adapter is considered ready only when API, signature,
// merchant, chain and token settings are present. Secret values are accessed by name and purpose.
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import type { EnvSource } from "@/lib/backend/env";
import { createMakaPayPayment, type Fetcher, type MakaPayRequest, type MakaPayResult } from "./api";
import { verifyMakaPayWebhook, type MakaPayWebhookResult } from "./webhook";

const API_KEY = "MAKAPAY_API_KEY";
const SIGNING_KEY = "MAKAPAY_WEBHOOK_SIGNING_KEY";
const MERCHANT = "MAKAPAY_MERCHANT_ADDRESS";
const CHAIN = "MAKAPAY_CHAIN_ID";
const TOKEN = "MAKAPAY_TOKEN_ADDRESS";

export function makaPaySetup(vars: EnvSource): { configured: boolean; missing: string[] } {
  const secrets = new SecretsManager(new EnvSecretsProvider(vars));
  const missing: string[] = [];
  if (!secrets.has(API_KEY)) missing.push(API_KEY);
  if (!secrets.has(SIGNING_KEY)) missing.push(SIGNING_KEY);
  if (!/^0x[a-fA-F0-9]{40}$/.test(vars[MERCHANT]?.trim() ?? "")) missing.push(MERCHANT);
  if (!/^\d{1,12}$/.test(vars[CHAIN]?.trim() ?? "")) missing.push(CHAIN);
  if (!/^0x[a-fA-F0-9]{40}$/.test(vars[TOKEN]?.trim() ?? "")) missing.push(TOKEN);
  return { configured: missing.length === 0, missing };
}

export async function createMakaPayPaymentFromEnv(
  vars: EnvSource,
  input: Omit<MakaPayRequest, "merchant" | "chainId" | "token">,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<MakaPayResult> {
  const setup = makaPaySetup(vars);
  if (!setup.configured) return { ok: false, error: "not_configured" };
  const secrets = new SecretsManager(new EnvSecretsProvider(vars));
  return secrets.use(API_KEY, "crear un enlace de pago de membresía MakaPay", (key) =>
    createMakaPayPayment(fetcher, key, {
      ...input,
      merchant: (vars[MERCHANT] as string).trim(),
      chainId: (vars[CHAIN] as string).trim(),
      token: (vars[TOKEN] as string).trim(),
    }),
  );
}

export async function verifyMakaPayWebhookFromEnv(
  vars: EnvSource,
  rawBody: string,
  signatureHeader: string | null,
): Promise<MakaPayWebhookResult> {
  const secrets = new SecretsManager(new EnvSecretsProvider(vars));
  if (!secrets.has(SIGNING_KEY)) return { ok: false, error: "missing_secret" };
  return secrets.use(SIGNING_KEY, "verificar la firma de un webhook MakaPay", (key) =>
    verifyMakaPayWebhook(rawBody, signatureHeader, key),
  );
}
