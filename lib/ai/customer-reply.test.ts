import { describe, expect, it } from "vitest";
import {
  customerReplyActivationFor,
  customerReplyReadiness,
  customerReplyRequestId,
  NEX_CUSTOMER_REPLY_AI,
} from "./customer-reply";

const tenant = "00000000-0000-4000-8000-0000000000b1";
const readyEnv = {
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_PUBLISHABLE_KEY: "publishable-key-for-tests-only",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key-for-tests-only",
  [NEX_CUSTOMER_REPLY_AI.activation]: tenant,
};

describe("NEX customer-reply AI gates", () => {
  it("requires an exact tenant activation", () => {
    expect(customerReplyActivationFor(readyEnv, tenant)).toBe(true);
    expect(customerReplyActivationFor(readyEnv, "00000000-0000-4000-8000-0000000000b2")).toBe(
      false,
    );
    expect(customerReplyActivationFor({}, tenant)).toBe(false);
  });

  it("never considers the current draft prompt ready, even with database and Worker configured", () => {
    const readiness = customerReplyReadiness(readyEnv, tenant, true);
    expect(readiness.ready).toBe(false);
    expect(readiness.missing).toContain("prompt y evals en estado activo");
  });

  it("identifies one message idempotently and separates different messages", async () => {
    const first = await customerReplyRequestId(tenant, "conversation-1", "message-1");
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await customerReplyRequestId(tenant, "conversation-1", "message-1")).toBe(first);
    expect(await customerReplyRequestId(tenant, "conversation-1", "message-2")).not.toBe(first);
  });
});
