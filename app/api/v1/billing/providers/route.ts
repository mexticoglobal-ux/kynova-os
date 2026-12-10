import { api, fail, ok } from "@/lib/api/handler";
import { membershipProviderReadinessFromEnv } from "@/lib/integrations/payments/server";

export const dynamic = "force-dynamic";

/** Read-only diagnostics for the signed-in company's billing admin; returns secret names, never values. */
export const GET = api(async ({ db }) => {
  const session = await db.bootstrap();
  if (
    !session.memberships.some(
      (membership) => membership.role === "owner" || membership.role === "admin",
    )
  )
    return fail("forbidden", 403);
  return ok({ providers: membershipProviderReadinessFromEnv(process.env) });
});
