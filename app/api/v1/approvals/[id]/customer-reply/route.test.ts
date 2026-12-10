import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ config: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/db/supabase-spike", () => ({
  getSupabaseSpikeConfig: mocks.config,
  createSupabaseSpikeServerClient: async () => ({
    auth: { getUser: mocks.getUser },
    rpc: mocks.rpc,
  }),
}));

import { POST } from "./route";

const ORIGIN = "https://kynova.test";
const APPROVAL = "00000000-0000-4000-8000-0000000000c2";
const call = (body: unknown) =>
  POST(
    new NextRequest(`${ORIGIN}/api/v1/approvals/${APPROVAL}/customer-reply`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: APPROVAL }) },
  );

beforeEach(() => {
  mocks.config.mockReset().mockReturnValue({ url: "https://x.supabase.co", publishableKey: "k" });
  mocks.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  mocks.rpc.mockReset().mockResolvedValue({ data: "approved_queued_not_sent", error: null });
});

describe("POST /api/v1/approvals/:id/customer-reply", () => {
  it("returns the database decision and confirms that no provider send happened", async () => {
    const response = await call({ approve: true });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "approved_queued_not_sent", sent: false });
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["decide_customer_reply_approval"]);
  });

  it("rejects invalid decisions before the database call", async () => {
    expect((await call({ approve: "yes" })).status).toBe(400);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
