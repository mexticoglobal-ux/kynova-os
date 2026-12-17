import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { newPartnerState } from "@/lib/contracts/platform/partners";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  getUser: vi.fn(),
  bootstrap: vi.fn(),
  getPartnerState: vi.fn(),
  runPartnerCommand: vi.fn(),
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
    bootstrap: mocks.bootstrap,
    getPartnerState: mocks.getPartnerState,
    runPartnerCommand: mocks.runPartnerCommand,
  }),
}));

import { GET, POST } from "./route";

const ORIGIN = "https://kynova.test";
const TENANT = "00000000-0000-4000-8000-0000000000a1";
const OTHER_TENANT = "00000000-0000-4000-8000-0000000000b2";
const USER = "00000000-0000-4000-8000-0000000000c3";
const session = { memberships: [{ tenantId: TENANT, role: "owner" }] };

const request = (url: string, method = "GET", body?: unknown) =>
  new NextRequest(`${ORIGIN}${url}`, {
    method,
    headers: method === "GET" ? undefined : { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  mocks.config
    .mockReset()
    .mockReturnValue({ url: "https://test.supabase.co", publishableKey: "test-key" });
  mocks.getUser
    .mockReset()
    .mockResolvedValue({ data: { user: { id: USER, email: "owner@example.test" } }, error: null });
  mocks.bootstrap.mockReset().mockResolvedValue(session);
  mocks.getPartnerState
    .mockReset()
    .mockResolvedValue({ provisioned: true, state: newPartnerState(), revision: 0 });
  mocks.runPartnerCommand.mockReset().mockImplementation(async (_tenantId, event) => ({
    provisioned: true,
    accepted: true,
    revision: 1,
    state: {
      ...newPartnerState(),
      sequence: 1,
      programs: [{ tenantId: TENANT, linkBase: "https://kynova.test/r" }],
      audit: [event],
    },
  }));
});

describe("/api/v1/partners", () => {
  it("reads the state only for a tenant the signed-in user belongs to", async () => {
    const response = await GET(request(`/api/v1/partners?tenantId=${TENANT}`), {
      params: Promise.resolve({}),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ revision: 0, state: { sequence: 0 } });
    expect(mocks.getPartnerState).toHaveBeenCalledWith(TENANT);

    const forbidden = await GET(request(`/api/v1/partners?tenantId=${OTHER_TENANT}`), {
      params: Promise.resolve({}),
    });
    expect(forbidden.status).toBe(403);
  });

  it("creates a program through the durable backend with the authenticated actor", async () => {
    const response = await POST(
      request("/api/v1/partners", "POST", {
        tenantId: TENANT,
        command: { type: "program.create", linkBase: "https://kynova.test/r" },
      }),
      { params: Promise.resolve({}) },
    );

    expect(response.status).toBe(200);
    expect(mocks.runPartnerCommand).toHaveBeenCalledWith(
      TENANT,
      expect.objectContaining({
        type: "program.create",
        tenantId: TENANT,
        actor: USER,
        linkBase: "https://kynova.test/r",
      }),
    );
  });

  it("rejects missing sessions, invalid origins, and malformed commands before writing", async () => {
    mocks.getUser.mockResolvedValueOnce({
      data: { user: null },
      error: { name: "AuthApiError", status: 401 },
    });
    const unauthenticated = await POST(
      request("/api/v1/partners", "POST", {
        tenantId: TENANT,
        command: { type: "program.create" },
      }),
      { params: Promise.resolve({}) },
    );
    expect(unauthenticated.status).toBe(401);

    const invalidOrigin = new NextRequest(`${ORIGIN}/api/v1/partners`, {
      method: "POST",
      headers: { origin: "https://attacker.test", "content-type": "application/json" },
      body: JSON.stringify({ tenantId: TENANT, command: { type: "program.create" } }),
    });
    expect((await POST(invalidOrigin, { params: Promise.resolve({}) })).status).toBe(403);

    expect(
      (
        await POST(
          request("/api/v1/partners", "POST", { tenantId: TENANT, command: { type: "unknown" } }),
          { params: Promise.resolve({}) },
        )
      ).status,
    ).toBe(400);
    expect(mocks.runPartnerCommand).not.toHaveBeenCalled();
  });
});
