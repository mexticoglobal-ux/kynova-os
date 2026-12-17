import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_NEXT_COOKIE } from "@/lib/db/supabase-spike";

const auth = vi.hoisted(() => ({ signInWithOtp: vi.fn() }));
type CookieToSet = { name: string; value: string; options?: Record<string, unknown> };
type ServerClientOptions = {
  cookieOptions: Record<string, unknown>;
  cookies: { getAll: () => unknown; setAll: (cookies: CookieToSet[]) => void };
};

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: ServerClientOptions) => ({
    auth: {
      signInWithOtp: async (...args: unknown[]) => {
        options.cookies.setAll([
          {
            name: "sb-test-auth-token-code-verifier",
            value: "pkce-verifier",
            options: { ...options.cookieOptions },
          },
        ]);
        return auth.signInWithOtp(...args);
      },
    },
  }),
}));

import { POST } from "./route";

const ORIGIN = "https://kynova-os-preview.novamarketingstudiocr.workers.dev";

function request(body: unknown, origin = ORIGIN) {
  const encoded = JSON.stringify(body);
  return new NextRequest(`${origin}/api/auth/request`, {
    method: "POST",
    headers: {
      origin,
      "content-type": "application/json",
      "content-length": String(encoded.length),
    },
    body: encoded,
  });
}

beforeEach(() => {
  vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-key");
  auth.signInWithOtp.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("app magic-link request", () => {
  it("uses the fixed Preview callback, allows first-time sign-up, and stores a safe return path", async () => {
    const response = await POST(request({ email: "Nova@Example.com", next: "/nex" }));

    expect(response.status).toBe(200);
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: "nova@example.com",
      options: {
        shouldCreateUser: true,
        emailRedirectTo: `${ORIGIN}/api/spike/auth/callback`,
      },
    });
    expect(response.cookies.get(AUTH_NEXT_COOKIE)).toMatchObject({
      value: "/nex",
      httpOnly: true,
      sameSite: "lax",
      path: "/",
    });
    expect(response.cookies.get("sb-test-auth-token-code-verifier")?.value).toBe("pkce-verifier");
  });

  it("rejects untrusted request origins before sending an email", async () => {
    const response = await POST(
      request({ email: "owner@example.com", next: "/nex" }, "https://attacker.example"),
    );
    expect(response.status).toBe(403);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it("falls back to dashboard for an untrusted return path", async () => {
    const response = await POST(
      request({ email: "owner@example.com", next: "//attacker.example" }),
    );
    expect(response.cookies.get(AUTH_NEXT_COOKIE)?.value).toBe("/dashboard");
  });
});
