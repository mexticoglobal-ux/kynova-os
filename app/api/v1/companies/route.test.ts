import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getUser: vi.fn(),
  createCompany: vi.fn(),
  createCompanyFromReferral: vi.fn(),
}));

vi.mock("@/lib/db/supabase-spike", () => ({
  getSupabaseSpikeConfig: mocks.config,
  createSupabaseSpikeServerClient: async () => ({ auth: { getUser: mocks.getUser } }),
}));

vi.mock("@/lib/db/backend", () => ({
  BackendError: class BackendError extends Error {
    constructor(readonly code: string) {
      super(code);
    }
  },
  createBackend: () => ({
    createCompany: mocks.createCompany,
    createCompanyFromPartnerReferral: mocks.createCompanyFromReferral,
  }),
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const request = (withCookie = true) =>
  new NextRequest(`${ORIGIN}/api/v1/companies`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      ...(withCookie ? { cookie: "kynova_partner_referral=KYN-AB12" } : {}),
    },
    body: JSON.stringify({ name: "Nova Test Company" }),
  });

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://test.supabase.co", publishableKey: "test" });
  mocks.getUser
    .mockReset()
    .mockResolvedValue({ data: { user: { id: "verified-user" } }, error: null });
  mocks.createCompany.mockReset().mockResolvedValue(TENANT);
  mocks.createCompanyFromReferral.mockReset().mockResolvedValue({
    tenantId: TENANT,
    referralAttributed: true,
  });
});

describe("POST /api/v1/companies referral attribution", () => {
  it("creates the company and uses the atomic referral operation when a valid referral cookie exists", async () => {
    const response = await POST(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(201);
    expect(mocks.createCompanyFromReferral).toHaveBeenCalledWith("Nova Test Company", "KYN-AB12");
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      tenantId: TENANT,
      referralAttempted: true,
      referralAttributed: true,
    });
    expect(response.headers.get("set-cookie")).toContain("kynova_partner_referral=");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("keeps normal signup working when there is no referral cookie", async () => {
    const response = await POST(request(false), { params: Promise.resolve({}) });

    expect(response.status).toBe(201);
    expect(mocks.createCompany).toHaveBeenCalledWith("Nova Test Company");
    expect(mocks.createCompanyFromReferral).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      referralAttempted: false,
      referralAttributed: false,
    });
  });

  it("never creates a second company when the referral operation already created one but could not attribute it", async () => {
    mocks.createCompanyFromReferral.mockResolvedValueOnce({
      tenantId: TENANT,
      referralAttributed: false,
    });

    const response = await POST(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(201);
    expect(mocks.createCompany).not.toHaveBeenCalled();
    expect(await response.json()).toMatchObject({
      referralAttempted: true,
      referralAttributed: false,
    });
  });
});
