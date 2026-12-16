import { api, ok } from "@/lib/api/handler";

export const dynamic = "force-dynamic";

export const GET = api(async ({ db }) =>
  ok({ tenantId: await db.resolvePartnerApplicationProgram() }),
);
