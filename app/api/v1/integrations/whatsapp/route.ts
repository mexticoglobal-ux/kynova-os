import { getCloudflareContext } from "@opennextjs/cloudflare";
import { asText, api, fail, ok, readBody } from "@/lib/api/handler";
import { isUuid } from "@/lib/contracts/tenancy";
import { provisionWhatsappAccount } from "@/lib/integrations/whatsapp/provision-server";

export const dynamic = "force-dynamic";

const FAILURE_STATUS: Record<string, number> = {
  configuration_invalid: 400,
  provider_rejected: 422,
  provider_unavailable: 503,
  provider_response_invalid: 502,
  not_configured: 503,
  already_connected: 409,
};

/** Owner/admin-only setup. The Meta bearer token is verified, encrypted and never returned or logged. */
export const POST = api(async ({ db, userId, request }) => {
  const body = await readBody(request);
  const tenantId = asText(body, "tenantId")?.trim() ?? "";
  const displayName = asText(body, "displayName")?.trim() ?? "";
  const phoneNumberId = asText(body, "phoneNumberId")?.trim() ?? "";
  const apiVersion = asText(body, "apiVersion")?.trim() ?? "";
  const accessToken = asText(body, "accessToken")?.trim() ?? "";
  if (!isUuid(tenantId) || !displayName || !phoneNumberId || !apiVersion || !accessToken)
    return fail("invalid_request", 400);

  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || (membership.role !== "owner" && membership.role !== "admin"))
    return fail("forbidden", 403);

  const result = await provisionWhatsappAccount(process.env, {
    tenantId,
    userId,
    displayName,
    phoneNumberId,
    apiVersion,
    accessToken,
  });
  if (!result.ok) return fail(result.reason, FAILURE_STATUS[result.reason] ?? 503);
  let senderEnabled = process.env.NEX_WHATSAPP_SENDER_ENABLED === "true";
  try {
    const context = await getCloudflareContext({ async: true });
    senderEnabled =
      (context.env as { NEX_WHATSAPP_SENDER_ENABLED?: string }).NEX_WHATSAPP_SENDER_ENABLED ===
      "true";
  } catch {
    // Local Node preview has no Workers bindings; its process environment is the fallback.
  }
  return ok({ ...result, senderEnabled }, 201);
});
