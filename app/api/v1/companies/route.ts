import { api, invalid, ok, readBody } from "@/lib/api/handler";
import { parseCompanyInput } from "@/lib/contracts/backend";
import { CODE_PATTERN } from "@/lib/contracts/platform/referral-center";
import { PARTNER_REFERRAL_COOKIE } from "@/lib/auth/paths";

export const dynamic = "force-dynamic";

export const POST = api(async ({ db, request }) => {
  const input = parseCompanyInput(await readBody(request));
  if (!input) return invalid();
  const code = request.cookies.get(PARTNER_REFERRAL_COOKIE)?.value;
  const referral =
    code && CODE_PATTERN.test(code)
      ? await db.createCompanyFromPartnerReferral(input.name, code)
      : null;
  const tenantId = referral?.tenantId ?? (await db.createCompany(input.name));
  const response = ok(
    {
      tenantId,
      referralAttempted: Boolean(code && CODE_PATTERN.test(code)),
      referralAttributed: referral?.referralAttributed ?? false,
    },
    201,
  );
  response.cookies.set(PARTNER_REFERRAL_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
});
