import { api, invalid, ok, readBody } from "@/lib/api/handler";
import { parseTenantId } from "@/lib/contracts/backend";

export const dynamic = "force-dynamic";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : null;
}

export const GET = api(async ({ db, request }) => {
  const tenantId = parseTenantId(new URL(request.url).searchParams.get("tenantId"));
  if (!tenantId) return invalid();
  const application = await db.getPartnerApplicationForUser(tenantId);
  return ok({ application });
});

export const POST = api(async ({ db, request }) => {
  const body = record(await readBody(request));
  const tenantId = parseTenantId(body?.tenantId);
  const name = text(body?.name, 120);
  const countryCode = text(body?.countryCode, 2);
  const phone = text(body?.phone, 16);
  const referralExperience =
    body?.referralExperience === undefined
      ? ""
      : typeof body.referralExperience === "string" && body.referralExperience.length <= 1000
        ? body.referralExperience.trim()
        : null;
  if (
    !tenantId ||
    !name ||
    name.length < 2 ||
    !countryCode ||
    !/^[A-Z]{2}$/.test(countryCode) ||
    !phone ||
    !/^\+[1-9]\d{7,14}$/.test(phone) ||
    body?.adultConfirmed !== true ||
    body?.privacyAccepted !== true ||
    referralExperience === null
  )
    return invalid();

  const application = await db.submitPartnerApplication({
    tenantId,
    name,
    countryCode,
    phone,
    adultConfirmed: true,
    privacyAccepted: true,
    referralExperience,
  });
  return ok({ application }, 201);
});
