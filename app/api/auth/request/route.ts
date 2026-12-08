import { NextResponse, type NextRequest } from "next/server";
import { parseSpikeEmail } from "@/lib/contracts/supabase-spike";
import { logAuthFailure } from "@/lib/db/supabase-auth-diagnostics";
import { createSupabaseSpikeRouteClient } from "@/lib/db/supabase-spike-route";
import { spikeCallbackUrl } from "@/lib/db/supabase-spike-config";
import {
  AUTH_NEXT_COOKIE,
  getSupabaseSpikeConfig,
  SPIKE_EMAIL_COOKIE,
  spikeEmailCookieOptions,
} from "@/lib/db/supabase-spike";
import { hasSameOrigin, isWithinBodyLimit, noStore } from "@/lib/db/supabase-spike-http";
import { asText, fail, readBody } from "@/lib/api/handler";
import { safeNext } from "@/lib/auth/paths";

export const dynamic = "force-dynamic";

// Sends the project's configured passwordless email (magic link or OTP). The callback destination is fixed to
// a trusted app origin; short-lived HttpOnly cookies preserve the OTP email and safe in-app return path.
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return fail("invalid_origin", 403);
  if (!isWithinBodyLimit(request, 1024)) return fail("request_too_large", 413);
  const callbackUrl = spikeCallbackUrl(request.url);
  if (!callbackUrl) return fail("origin_not_allowed", 403);
  if (!getSupabaseSpikeConfig()) {
    logAuthFailure("auth.request.not_configured", null);
    return fail("not_configured", 503);
  }
  const body = await readBody(request);
  const email = parseSpikeEmail(asText(body, "email"));
  if (!email) return fail("invalid_email", 400);
  const next = safeNext(asText(body, "next"));

  const response = noStore(NextResponse.json({ ok: true }));
  try {
    const supabase = createSupabaseSpikeRouteClient(request, response, { signingIn: true });
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: true, emailRedirectTo: callbackUrl },
    });
    if (error) {
      logAuthFailure("auth.request", error);
      return fail("send_failed", error.status === 429 ? 429 : 502);
    }
  } catch (error) {
    logAuthFailure("auth.request.thrown", error);
    return fail("unavailable", 503);
  }
  response.cookies.set(SPIKE_EMAIL_COOKIE, email, spikeEmailCookieOptions(10 * 60));
  response.cookies.set(AUTH_NEXT_COOKIE, next, spikeEmailCookieOptions(10 * 60));
  return response;
}
