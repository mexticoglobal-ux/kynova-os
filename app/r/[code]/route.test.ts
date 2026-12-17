import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { PARTNER_REFERRAL_COOKIE } from "@/lib/auth/paths";
import { GET } from "./route";

describe("GET /r/[code]", () => {
  it("stores a valid referral code in a protected 30-day cookie and redirects to KYNOVA", async () => {
    const request = new NextRequest("https://kynova.test/r/KYN-AB12");
    const response = await GET(request, { params: Promise.resolve({ code: "KYN-AB12" }) });
    const cookie = response.cookies.get(PARTNER_REFERRAL_COOKIE);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("https://kynova.test/");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(cookie).toMatchObject({
      name: PARTNER_REFERRAL_COOKIE,
      value: "KYN-AB12",
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
  });

  it("clears the referral cookie for malformed codes", async () => {
    const request = new NextRequest("https://kynova.test/r/not-valid");
    const response = await GET(request, { params: Promise.resolve({ code: "not-valid" }) });

    expect(response.status).toBe(307);
    expect(response.cookies.get(PARTNER_REFERRAL_COOKIE)).toMatchObject({ value: "", maxAge: 0 });
  });
});
