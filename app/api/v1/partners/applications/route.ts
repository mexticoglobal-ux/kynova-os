import { api, fail, invalid, ok, readBody } from "@/lib/api/handler";
import { can, parseTenantId } from "@/lib/contracts/backend";

export const dynamic = "force-dynamic";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export const GET = api(async ({ db, request }) => {
  const tenantId = parseTenantId(new URL(request.url).searchParams.get("tenantId"));
  if (!tenantId) return invalid();
  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);
  return ok({ applications: await db.listPartnerApplications(tenantId) });
});

export const PATCH = api(async ({ db, request }) => {
  const body = record(await readBody(request));
  const tenantId = parseTenantId(body?.tenantId);
  const applicationId = typeof body?.applicationId === "string" ? body.applicationId : "";
  const decision = body?.decision;
  if (
    !tenantId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(applicationId) ||
    (decision !== "accepted" && decision !== "rejected")
  )
    return invalid();
  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);
  await db.decidePartnerApplication(tenantId, applicationId, decision);
  return ok();
});
