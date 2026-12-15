import { NextResponse, type NextRequest } from "next/server";
import { CODE_PATTERN } from "@/lib/contracts/platform/referral-center";
import { PARTNER_REFERRAL_COOKIE } from "@/lib/auth/paths";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const response = NextResponse.redirect(new URL("/", request.url), 307);
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Pragma", "no-cache");
  const valid = CODE_PATTERN.test(code);
  response.cookies.set(PARTNER_REFERRAL_COOKIE, valid ? code : "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: valid ? 30 * 24 * 60 * 60 : 0,
  });
  return response;
}
