import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { keepPendingSignIn } from "@/lib/db/supabase-auth-cookies";
import { getSupabaseSpikeConfig } from "@/lib/db/supabase-spike-config";
import { APP_PATHS, loginPath } from "@/lib/auth/paths";

const NO_STORE = "private, no-store, max-age=0";

const noStore = (response: NextResponse) => {
  response.headers.set("Cache-Control", NO_STORE);
  response.headers.set("Pragma", "no-cache");
  response.headers.set("Expires", "0");
  return response;
};

const isAppPath = (pathname: string) =>
  APP_PATHS.some((prefix) => pathname === `/${prefix}` || pathname.startsWith(`/${prefix}/`));

export async function middleware(request: NextRequest) {
  let response = noStore(NextResponse.next({ request }));

  const config = getSupabaseSpikeConfig();
  // Without a Supabase project the app runs in demonstration mode: nothing to guard.
  if (!config) return response;

  const supabase = createServerClient(config.url, config.publishableKey, {
    cookieOptions: {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(batch) {
        // keeping a session alive never deletes the PKCE verifier of a sign-in in progress
        const cookiesToSet = keepPendingSignIn(batch);
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = noStore(NextResponse.next({ request }));
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  // Refreshes the session cookie. getClaims verifies the token locally and cheaply: this is only the first gate.
  // Server pages and /api/v1 routes still ask the Auth server (getUser), so a revoked session does not get through.
  let signedIn = false;
  try {
    const { data } = await supabase.auth.getClaims();
    signedIn = Boolean(data?.claims?.sub);
  } catch {
    // Supabase unavailable: protected pages fail closed below.
  }

  const { pathname } = request.nextUrl;
  const redirect = (path: string) => {
    const target = noStore(NextResponse.redirect(new URL(path, request.url), 307));
    response.cookies.getAll().forEach((cookie) => target.cookies.set(cookie));
    return target;
  };

  if (!signedIn && isAppPath(pathname))
    return redirect(loginPath(pathname, request.nextUrl.search));
  if (signedIn && pathname === "/login") return redirect("/dashboard");
  return response;
}

// Next.js reads the matcher statically at build time, so it is written out. Keep it in step with APP_PATHS
// (lib/auth/paths.ts): lib/auth/paths.test.ts fails if they drift apart.
export const config = {
  matcher: [
    "/spike/:path*",
    "/api/spike/:path*",
    "/api/profile/:path*",
    "/api/auth/:path*",
    "/api/v1/:path*",
    "/login",
    "/dashboard",
    "/dashboard/:path*",
    "/nex",
    "/nex/:path*",
    "/sales",
    "/sales/:path*",
    "/marketing",
    "/marketing/:path*",
    "/clients",
    "/clients/:path*",
    "/properties",
    "/properties/:path*",
    "/automation",
    "/automation/:path*",
    "/finance",
    "/finance/:path*",
    "/analytics",
    "/analytics/:path*",
    "/settings",
    "/settings/:path*",
    "/platform",
    "/platform/:path*",
    "/onboarding",
    "/onboarding/:path*",
    "/partner-portal",
    "/partner-portal/:path*",
  ],
};
