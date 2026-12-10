import { describe, expect, it, vi } from "vitest";
import type { ClaimedReply } from "@/lib/contracts/whatsapp-outbox";
import { runWhatsappSender, type WhatsappSenderDeps } from "./sender-worker";

const row: ClaimedReply = {
  id: "10000000-0000-4000-8000-000000000001",
  tenantId: "20000000-0000-4000-8000-000000000001",
  integrationAccountId: "30000000-0000-4000-8000-000000000001",
  externalAccountId: "987654321012345",
  conversationId: "40000000-0000-4000-8000-000000000001",
  attempt: 1,
  idempotencyKey: "wa:conversation:inbound",
  claimToken: "50000000-0000-4000-8000-000000000001",
  payload: { type: "text", to: "50672409291", text: { body: "Hola, soy NEX." } },
};
const config = {
  accessToken: "fake-token-for-tests-0123456789012345",
  apiVersion: "v27.0",
  phoneNumberId: "987654321012345",
};
const deps = (overrides: Partial<WhatsappSenderDeps> = {}): WhatsappSenderDeps => ({
  claim: vi.fn(async () => [row]),
  credential: vi.fn(async () => config),
  send: vi.fn(async () => ({ outcome: "accepted" as const, providerMessageId: "wamid.test1234" })),
  complete: vi.fn(async () => ({})),
  ...overrides,
});

describe("runWhatsappSender", () => {
  it("never claims or sends while disabled", async () => {
    const d = deps();
    await expect(runWhatsappSender(false, d)).resolves.toEqual({ disabled: true });
    expect(d.claim).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });
  it("sends only approved text and records the provider result", async () => {
    const d = deps();
    await expect(runWhatsappSender(true, d)).resolves.toEqual({
      disabled: false,
      claimed: 1,
      completed: 1,
    });
    expect(d.send).toHaveBeenCalledWith(config, {
      approval: "approved",
      recipient: "50672409291",
      text: "Hola, soy NEX.",
    });
    expect(d.complete).toHaveBeenCalledWith(row.id, row.claimToken, {
      outcome: "accepted",
      providerMessageId: "wamid.test1234",
    });
  });
  it("rejects malformed payload without calling the provider", async () => {
    const d = deps({
      claim: vi.fn(async () => [{ ...row, payload: { type: "template", to: "x" } }]),
    });
    await runWhatsappSender(true, d);
    expect(d.send).not.toHaveBeenCalled();
    expect(d.complete).toHaveBeenCalledWith(row.id, row.claimToken, {
      outcome: "rejected",
      errorCode: "message_invalid",
    });
  });
  it("does not send when the account has no usable credential", async () => {
    const d = deps({ credential: vi.fn(async () => null) });
    await runWhatsappSender(true, d);
    expect(d.send).not.toHaveBeenCalled();
    expect(d.complete).toHaveBeenCalledWith(row.id, row.claimToken, {
      outcome: "rejected",
      errorCode: "credential_unavailable",
    });
  });
  it("never auto-retries when the provider call throws with an unknown delivery result", async () => {
    const d = deps({
      send: vi.fn(async () => {
        throw new Error("ambiguous result");
      }),
    });
    await runWhatsappSender(true, d);
    expect(d.complete).toHaveBeenCalledWith(row.id, row.claimToken, {
      outcome: "unknown",
      errorCode: "transport_unknown",
    });
  });
});
