import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ config: vi.fn(), getUser: vi.fn(), getPortal: vi.fn() }));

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
  createBackend: () => ({ getMyPartnerPortal: mocks.getPortal }),
}));

import { GET } from "./route";

const portal = {
  partner: {
    name: "Partner Demo",
    category: "referral",
    status: "active",
    tier: "registered",
    ratePercent: 5,
    code: "KYN-AB12",
    link: "https://kynova.test/r/KYN-AB12",
  },
  metrics: {
    activePayingClients: 2,
    signups: 3,
    validatingMicros: 0,
    approvedMicros: 100000000,
    paidMicros: 0,
    availableMicros: 100000000,
    minimumPayoutMicros: 100000000,
  },
  clients: [{ label: "Cliente 1", status: "active", since: "2026-12-01T00:00:00Z" }],
  commissions: [],
  payouts: [],
};

const request = (url = "https://kynova.test/api/v1/partner-portal") => new NextRequest(url);

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://test.supabase.co", publishableKey: "test" });
  mocks.getUser
    .mockReset()
    .mockResolvedValue({ data: { user: { id: "verified-user" } }, error: null });
  mocks.getPortal.mockReset().mockResolvedValue(portal);
});

describe("GET /api/v1/partner-portal", () => {
  it("returns only the signed-in user's portal snapshot and disables caching", async () => {
    const response = await GET(
      request("https://kynova.test/api/v1/partner-portal?partnerId=someone-else"),
      {
        params: Promise.resolve({}),
      },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toEqual({ portal });
    expect(mocks.getPortal).toHaveBeenCalledOnce();
  });

  it("rejects anonymous access before reading partner data", async () => {
    mocks.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });

    const response = await GET(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(401);
    expect(mocks.getPortal).not.toHaveBeenCalled();
  });

  it("returns a generic not-found response when the verified account has no unique active partner", async () => {
    mocks.getPortal.mockResolvedValueOnce(null);

    const response = await GET(request(), { params: Promise.resolve({}) });

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "partner_not_found" });
  });
});
