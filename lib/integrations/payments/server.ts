// Wires the membership webhooks to the server's environment. A provider is OFF unless it is BOTH named in KYNOVA_MEMBERSHIP_PROVIDERS and fully configured. Secrets come only through the
// Secrets Manager. Tilopay and dLocal have no adapter at all: no value can switch them on. These credentials are KYNOVA's own merchant accounts, never a customer company's.

import { loadConfig, type EnvSource } from "@/lib/backend/env";
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import type { MembershipProvider, WebhookAdapter } from "@/lib/contracts/membership-payments";
import { SupabaseClients } from "@/lib/db/core-clients";
import {
  applyMembershipPayment,
  createMembershipOrder,
  linkPayPalMembershipOrder,
  membershipOrderForPayPalCapture,
  prepareMembershipSubscription,
  recordMembershipAdjustment,
  type PayPalMembershipOrder,
} from "@/lib/db/membership-billing";
import {
  createMakaPayPaymentFromEnv,
  makaPaySetup,
  verifyMakaPayWebhookFromEnv,
} from "@/lib/integrations/makapay/server";
import { makaPayAdapter } from "./makapay-adapter";
import {
  capturePayPalOrder,
  createPayPalOrder,
  payPalAdapter,
  type Fetcher,
  type PayPalMerchantConfig,
} from "./paypal-adapter";
import type { CheckoutDeps } from "./checkout";
import type { WebhookDeps } from "./webhook-handler";

export const ACTIVATION = "KYNOVA_MEMBERSHIP_PROVIDERS";
// Read only here. They are not in the Backend Core's ENV_SPEC yet (its secret list is fixed by a test): adding them is part of enabling PayPal.
const PAYPAL_NAMES = ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET", "PAYPAL_WEBHOOK_ID"] as const;
const PAYPAL_MERCHANT_NAMES = ["PAYPAL_CLIENT_ID", "PAYPAL_CLIENT_SECRET"] as const;

export type ProviderReadiness = {
  enabled: boolean;
  missing: string[];
  mode: "sandbox" | "live" | "not_applicable" | "not_configured";
};

/** Safe diagnostics for an authenticated billing screen: reports configured names, never secret values. */
export function membershipProviderReadinessFromEnv(
  vars: EnvSource,
): Record<"paypal" | "makapay", { checkout: ProviderReadiness; webhook: ProviderReadiness }> {
  const activatedProviders = new Set(
    (vars[ACTIVATION] ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const paypalSecrets = new SecretsManager(new EnvSecretsProvider(vars, PAYPAL_NAMES));
  const paypalMerchantSecrets = new SecretsManager(
    new EnvSecretsProvider(vars, PAYPAL_MERCHANT_NAMES),
  );
  const environment = vars.PAYPAL_ENVIRONMENT?.trim();
  const paypalMode =
    environment === "sandbox" || environment === "live" ? environment : "not_configured";
  const paypalBase = vars.KYNOVA_PUBLIC_BASE_URL?.trim();
  let validReturnBase = false;
  try {
    const parsed = new URL(paypalBase ?? "");
    validReturnBase =
      parsed.origin === paypalBase &&
      (parsed.protocol === "https:" ||
        (environment === "sandbox" &&
          parsed.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(parsed.hostname)));
  } catch {
    /* missing or invalid return URL */
  }
  const paypalActivationMissing = activatedProviders.has("paypal") ? [] : [ACTIVATION];
  const paypalModeMissing = paypalMode === "not_configured" ? ["PAYPAL_ENVIRONMENT"] : [];
  const paypalMerchantMissing = PAYPAL_MERCHANT_NAMES.filter(
    (name) => !paypalMerchantSecrets.has(name),
  );
  const paypalCheckoutMissing = [
    ...paypalActivationMissing,
    ...paypalModeMissing,
    ...paypalMerchantMissing,
    ...(!validReturnBase ? ["KYNOVA_PUBLIC_BASE_URL"] : []),
  ];
  const paypalWebhookMissing = [
    ...paypalActivationMissing,
    ...paypalModeMissing,
    ...PAYPAL_NAMES.filter((name) => !paypalSecrets.has(name)),
  ];

  const makaSetup = makaPaySetup(vars);
  const makaActivationMissing = activatedProviders.has("makapay") ? [] : [ACTIVATION];
  const makaCheckoutMissing = [
    ...makaActivationMissing,
    ...makaSetup.missing,
    ...(vars.MAKAPAY_TOKEN_CURRENCY?.trim() === "USD" ? [] : ["MAKAPAY_TOKEN_CURRENCY"]),
  ];
  const makaWebhookMissing = [
    ...makaActivationMissing,
    ...makaSetup.missing.filter(
      (name) =>
        name !== "MAKAPAY_MERCHANT_ADDRESS" &&
        name !== "MAKAPAY_CHAIN_ID" &&
        name !== "MAKAPAY_TOKEN_ADDRESS",
    ),
  ];

  const result = (missing: string[], mode: ProviderReadiness["mode"]): ProviderReadiness => ({
    enabled: missing.length === 0,
    missing: [...new Set(missing)],
    mode,
  });
  return {
    paypal: {
      checkout: result(paypalCheckoutMissing, paypalMode),
      webhook: result(paypalWebhookMissing, paypalMode),
    },
    makapay: {
      checkout: result(makaCheckoutMissing, "not_applicable"),
      webhook: result(makaWebhookMissing, "not_applicable"),
    },
  };
}

export async function payPalMerchantConfigFromEnv(
  vars: EnvSource,
): Promise<PayPalMerchantConfig | null> {
  if (!activated(vars, "paypal")) return null;
  const secrets = new SecretsManager(new EnvSecretsProvider(vars, PAYPAL_MERCHANT_NAMES));
  const environment = vars.PAYPAL_ENVIRONMENT?.trim();
  if (
    !secrets.has("PAYPAL_CLIENT_ID") ||
    !secrets.has("PAYPAL_CLIENT_SECRET") ||
    (environment !== "sandbox" && environment !== "live")
  )
    return null;
  const read = (name: (typeof PAYPAL_MERCHANT_NAMES)[number]) =>
    secrets.use(name, "crear o capturar una orden de membresía de PayPal", (value) => value);
  return {
    clientId: await read("PAYPAL_CLIENT_ID"),
    clientSecret: await read("PAYPAL_CLIENT_SECRET"),
    environment,
  };
}

/** Expired or cancelled local orders must never be captured from an approval webhook. Already-paid orders remain readable for idempotent retries. */
export function canCaptureApprovedPayPalOrder(
  order: { status: "open" | "paid" | "cancelled"; expiresAt: string } | null,
  now = Date.now(),
): boolean {
  if (!order) return false;
  if (order.status === "paid") return true;
  return (
    order.status === "open" &&
    Number.isFinite(Date.parse(order.expiresAt)) &&
    Date.parse(order.expiresAt) > now
  );
}

export const activated = (vars: EnvSource, provider: MembershipProvider): boolean =>
  (vars[ACTIVATION] ?? "")
    .split(",")
    .map((item) => item.trim())
    .includes(provider);

export async function membershipAdapterFromEnv(
  vars: EnvSource,
  provider: MembershipProvider,
  fetcher: Fetcher = (url, init) => fetch(url, init),
): Promise<WebhookAdapter | null> {
  if (!activated(vars, provider)) return null;
  if (provider === "makapay")
    return makaPaySetup(vars).configured
      ? makaPayAdapter((raw, signature) => verifyMakaPayWebhookFromEnv(vars, raw, signature))
      : null;
  if (provider === "paypal") {
    const secrets = new SecretsManager(new EnvSecretsProvider(vars, PAYPAL_NAMES));
    const environment = vars.PAYPAL_ENVIRONMENT?.trim();
    if (
      PAYPAL_NAMES.some((name) => !secrets.has(name)) ||
      (environment !== "sandbox" && environment !== "live")
    )
      return null;
    const read = (name: string) =>
      secrets.use(name, "verificar un webhook de membresía de PayPal", (value) => value);
    return payPalAdapter(
      {
        clientId: await read("PAYPAL_CLIENT_ID"),
        clientSecret: await read("PAYPAL_CLIENT_SECRET"),
        webhookId: await read("PAYPAL_WEBHOOK_ID"),
        environment,
      },
      fetcher,
    );
  }
  return null;
}

export function membershipWebhookDepsFromEnv(vars: EnvSource): WebhookDeps {
  const clients = new SupabaseClients(
    loadConfig(vars),
    new SecretsManager(new EnvSecretsProvider(vars)),
  );
  return {
    adapterFor: (provider) => membershipAdapterFromEnv(vars, provider),
    captureApprovedPayPalOrder: async (providerOrderId) => {
      const config = await payPalMerchantConfigFromEnv(vars);
      if (!config) throw new Error("PayPal merchant configuration missing");
      const service = await clients.serviceClient();
      const order = await membershipOrderForPayPalCapture(service, providerOrderId);
      if (!order) throw new Error("No matching KYNOVA PayPal order");
      if (!canCaptureApprovedPayPalOrder(order)) return { disposition: "closed" };
      // the PayPal order is checked against the stored one BEFORE it is captured; whatever was captured then goes to the ledger, which records a difference instead of losing it
      const captured = await capturePayPalOrder(
        config,
        {
          orderId: providerOrderId,
          orderRef: order.orderRef,
          expected: { amountMinor: order.amountMinor, currency: order.currency },
        },
        (url, init) => fetch(url, init),
      );
      if (!captured.ok) throw new Error("PayPal capture not yet verified against the stored order");
      return applyMembershipPayment(service, "paypal", captured.notice, captured.contentHash);
    },
    ledger: {
      applyPayment: async (provider, notice, hash) => {
        const service = await clients.serviceClient();
        if (provider === "paypal" && notice.providerOrderId) {
          const order = await membershipOrderForPayPalCapture(service, notice.providerOrderId);
          if (!order || (notice.orderRef !== null && notice.orderRef !== order.orderRef))
            throw new Error("PayPal capture does not match a stored KYNOVA order");
          return applyMembershipPayment(
            service,
            provider,
            { ...notice, orderRef: order.orderRef },
            hash,
          );
        }
        if (!notice.orderRef) throw new Error("Payment has no KYNOVA order reference");
        return applyMembershipPayment(service, provider, notice, hash);
      },
      recordAdjustment: async (provider, notice, hash) =>
        recordMembershipAdjustment(await clients.serviceClient(), provider, notice, hash),
    },
  };
}

/** Checkout is off until the provider is explicitly activated, its merchant setup is complete and the selected token is declared USD-pegged. */
export function membershipCheckoutDepsFromEnv(vars: EnvSource): CheckoutDeps {
  const clients = new SupabaseClients(
    loadConfig(vars),
    new SecretsManager(new EnvSecretsProvider(vars)),
  );
  const paypalSecrets = new SecretsManager(new EnvSecretsProvider(vars, PAYPAL_MERCHANT_NAMES));
  const ready =
    activated(vars, "makapay") &&
    makaPaySetup(vars).configured &&
    vars.MAKAPAY_TOKEN_CURRENCY?.trim() === "USD";
  const paypalEnvironment = vars.PAYPAL_ENVIRONMENT?.trim();
  const base = vars.KYNOVA_PUBLIC_BASE_URL?.trim();
  let returnBase: string | null = null;
  try {
    const parsed = new URL(base ?? "");
    if (
      parsed.origin === base &&
      (parsed.protocol === "https:" ||
        (paypalEnvironment === "sandbox" &&
          parsed.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(parsed.hostname)))
    )
      returnBase = parsed.origin;
  } catch {
    /* absent or invalid public base keeps checkout disabled */
  }
  return {
    makaPayAsset: () => {
      const assetAddress = vars.MAKAPAY_TOKEN_ADDRESS?.trim();
      const chainId = vars.MAKAPAY_CHAIN_ID?.trim();
      const merchant = vars.MAKAPAY_MERCHANT_ADDRESS?.trim();
      return ready && assetAddress && chainId && merchant
        ? { token: assetAddress, chainId, merchant }
        : null;
    },
    storeOrder: async (order) => createMembershipOrder(await clients.serviceClient(), order),
    createMakaPayLink: ({ amount, orderId, description }) =>
      createMakaPayPaymentFromEnv(vars, { amount, orderId, description }),
    paypalReady: () =>
      activated(vars, "paypal") &&
      returnBase !== null &&
      PAYPAL_MERCHANT_NAMES.every((name) => paypalSecrets.has(name)) &&
      (paypalEnvironment === "sandbox" || paypalEnvironment === "live"),
    createPayPalOrder: async ({ orderRef, amount, description }) => {
      const config = await payPalMerchantConfigFromEnv(vars);
      if (!config || !returnBase) return { ok: false, error: "provider_unavailable" };
      return createPayPalOrder(
        config,
        {
          orderRef,
          amount,
          description,
          returnUrl: `${returnBase}/billing/paypal/return`,
          cancelUrl: `${returnBase}/billing/paypal/cancel`,
        },
        (url, init) => fetch(url, init),
      );
    },
    linkPayPalOrder: async (orderRef, providerOrderId) =>
      linkPayPalMembershipOrder(await clients.serviceClient(), orderRef, providerOrderId),
    now: () => new Date(),
  };
}

/** Server-only accessors keep the Backend Core outside of API route modules. */
async function membershipServiceClient(vars: EnvSource) {
  return new SupabaseClients(
    loadConfig(vars),
    new SecretsManager(new EnvSecretsProvider(vars)),
  ).serviceClient();
}

export async function prepareMembershipSubscriptionFromEnv(
  vars: EnvSource,
  tenantId: string,
  planCode: string,
  timeZone: string,
): Promise<string> {
  return prepareMembershipSubscription(
    await membershipServiceClient(vars),
    tenantId,
    planCode,
    timeZone,
  );
}

export async function membershipOrderForPayPalCaptureFromEnv(
  vars: EnvSource,
  providerOrderId: string,
): Promise<PayPalMembershipOrder | null> {
  return membershipOrderForPayPalCapture(await membershipServiceClient(vars), providerOrderId);
}

export async function capturePayPalMembershipOrderFromEnv(
  vars: EnvSource,
  providerOrderId: string,
  order: PayPalMembershipOrder,
): Promise<
  | { ok: true; answer: Awaited<ReturnType<typeof applyMembershipPayment>> }
  | {
      ok: false;
      error: "not_configured" | "provider_unavailable" | "order_mismatch" | "not_approved";
    }
> {
  const config = await payPalMerchantConfigFromEnv(vars);
  if (!config) return { ok: false, error: "not_configured" };
  const captured = await capturePayPalOrder(
    config,
    {
      orderId: providerOrderId,
      orderRef: order.orderRef,
      expected: { amountMinor: order.amountMinor, currency: order.currency },
    },
    (url, init) => fetch(url, init),
  );
  if (!captured.ok) return captured;
  // the ledger judges the captured money against the stored order and RECORDS a difference (a mismatch holds access and is kept for reconciliation)
  return {
    ok: true,
    answer: await applyMembershipPayment(
      await membershipServiceClient(vars),
      "paypal",
      captured.notice,
      captured.contentHash,
    ),
  };
}
