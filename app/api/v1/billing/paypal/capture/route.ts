import { api, fail, invalid, ok, readBody } from "@/lib/api/handler";
import {
  capturePayPalMembershipOrderFromEnv,
  membershipOrderForPayPalCaptureFromEnv,
} from "@/lib/integrations/payments/server";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9-]{5,64}$/;
/** Captures only the PayPal order already bound to the signed-in tenant's stored membership order. */
export const POST = api(async ({ db, request }) => {
  const body = await readBody(request);
  const providerOrderId =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>).providerOrderId
      : null;
  if (typeof providerOrderId !== "string" || !ID.test(providerOrderId)) return invalid();

  const session = await db.bootstrap();
  const order = await membershipOrderForPayPalCaptureFromEnv(process.env, providerOrderId);
  if (!order) return fail("order_not_found", 404);
  const membership = session.memberships.find((item) => item.tenantId === order.tenantId);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin"))
    return fail("forbidden", 403);
  if (order.status !== "open" && order.status !== "paid") return fail("order_closed", 409);
  if (order.status === "open" && Date.parse(order.expiresAt) <= Date.now())
    return fail("order_expired", 409);

  const result = await capturePayPalMembershipOrderFromEnv(process.env, providerOrderId, order);
  if (!result.ok)
    return fail(
      result.error,
      result.error === "not_approved" || result.error === "order_mismatch" ? 409 : 503,
    );
  return ok({
    disposition: result.answer.disposition,
    duplicate: result.answer.duplicate,
    reason: result.answer.reason,
  });
});
