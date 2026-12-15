import { api, fail, ok } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

export const GET = api(async ({ db }) => {
  const portal = await db.getMyPartnerPortal();
  return portal ? ok({ portal }) : fail("partner_not_found", 404);
});
