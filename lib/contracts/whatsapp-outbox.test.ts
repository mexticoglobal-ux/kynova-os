import { describe, expect, it } from "vitest";
import { parseClaimedReplies, parseOutboxCompletion } from "./whatsapp-outbox";

const claimed = {
  id: "o1",
  tenantId: "t1",
  integrationAccountId: "a1",
  externalAccountId: "700",
  conversationId: "c1",
  attempt: 1,
  idempotencyKey: "k",
  claimToken: "tok",
  payload: { to: "50600000000" },
};

describe("the answers of the WhatsApp outbox", () => {
  it("accepts only complete claims", () => {
    expect(parseClaimedReplies([claimed])).toEqual([claimed]);
    expect(parseClaimedReplies([])).toEqual([]);
    for (const bad of [
      null,
      {},
      [{ ...claimed, claimToken: "" }],
      [{ ...claimed, attempt: 0 }],
      [{ ...claimed, payload: "x" }],
    ])
      expect(parseClaimedReplies(bad)).toBeNull();
  });
  it("accepts only known completion states", () => {
    expect(parseOutboxCompletion({ status: "sent", attempts: 1, duplicate: false })).toEqual({
      status: "sent",
      attempts: 1,
      duplicate: false,
    });
    expect(
      parseOutboxCompletion({ status: "delivered", attempts: 1, duplicate: false }),
    ).toBeNull();
    expect(parseOutboxCompletion(null)).toBeNull();
  });
});
