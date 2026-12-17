import { api, fail, invalid, ok, readBody } from "@/lib/api/handler";
import { parseTenantId } from "@/lib/contracts/backend";
import { isMembershipProvider } from "@/lib/contracts/membership-payments";
import { createMembershipCheckout, membershipPrice } from "@/lib/integrations/payments/checkout";
import {
  membershipCheckoutDepsFromEnv,
  prepareMembershipSubscriptionFromEnv,
} from "@/lib/integrations/payments/server";
import { PROVIDER_STATES } from "@/lib/integrations/payments/providers";

export const dynamic = "force-dynamic";

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Creates an order for the signed-in company's existing subscription. The browser never supplies an amount, asset, or merchant destination. */
export const POST = api(async ({ db, request }) => {
  const body = object(await readBody(request));
  const tenantId = typeof body?.tenantId === "string" ? parseTenantId(body.tenantId) : null;
  const planCode =
    typeof body?.planCode === "string" && /^[a-z][a-z0-9._-]{0,59}$/.test(body.planCode)
      ? body.planCode
      : null;
  const provider =
    typeof body?.provider === "string" && isMembershipProvider(body.provider)
      ? body.provider
      : null;
  const timeZone =
    typeof body?.timeZone === "string" && body.timeZone.length <= 64
      ? body.timeZone
      : "America/Costa_Rica";
  if (!tenantId || !planCode || !provider) return invalid();

  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin"))
    return fail("forbidden", 403);

  if (membershipPrice(planCode) === null) return fail("invalid_plan", 400);
  const checkoutDeps = membershipCheckoutDepsFromEnv(process.env);
  const checkoutKind = PROVIDER_STATES.find((item) => item.id === provider)?.checkout;
  if (!checkoutKind || checkoutKind === "none") return fail("provider_disabled", 409);
  if (provider === "makapay" && !checkoutDeps.makaPayAsset()) return fail("not_configured", 503);
  if (provider === "paypal" && !checkoutDeps.paypalReady()) return fail("not_configured", 503);

  const subscriptionId = await prepareMembershipSubscriptionFromEnv(
    process.env,
    tenantId,
    planCode,
    timeZone,
  );

  const result = await createMembershipCheckout(checkoutDeps, {
    tenantId,
    subscriptionId,
    planCode,
    provider,
  });
  if (!result.ok) {
    const status =
      result.error === "invalid_plan" ? 400 : result.error === "provider_disabled" ? 409 : 503;
    return fail(result.error, status);
  }
  return ok(
    {
      checkoutUrl: result.url,
      orderRef: result.orderRef,
      amountMinor: result.amountMinor,
      currency: result.currency,
      expiresAt: result.expiresAt,
    },
    201,
  );
});
