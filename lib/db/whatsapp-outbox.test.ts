import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import {
  claimWhatsappReplies,
  completeWhatsappReply,
  recordWhatsappDeliveryStatus,
} from "./whatsapp-outbox";

const client = (data: unknown, error: { code: string } | null = null) => {
  const rpc = vi.fn(async () => ({ data, error }));
  return { rpc, client: { rpc } as unknown as SupabaseClient };
};

describe("access to the WhatsApp outbox (a fake client: no database)", () => {
  it("sends each result with only the field its outcome allows", async () => {
    const done = client({ status: "sent", attempts: 1, duplicate: false });
    await completeWhatsappReply(done.client, "o1", "tok", {
      outcome: "accepted",
      providerMessageId: "wamid.1",
    });
    expect(done.rpc).toHaveBeenCalledWith("complete_whatsapp_outbox", {
      p_id: "o1",
      p_claim_token: "tok",
      p_outcome: "accepted",
      p_provider_message_id: "wamid.1",
      p_error_code: null,
    });
    await completeWhatsappReply(done.client, "o1", "tok", {
      outcome: "retry",
      errorCode: "rate_limited",
    });
    expect(done.rpc).toHaveBeenLastCalledWith("complete_whatsapp_outbox", {
      p_id: "o1",
      p_claim_token: "tok",
      p_outcome: "retry",
      p_provider_message_id: null,
      p_error_code: "rate_limited",
    });
  });
  it("refuses answers it does not know and carries database refusals as codes", async () => {
    await expect(claimWhatsappReplies(client({}).client)).rejects.toMatchObject({
      code: "unavailable",
    });
    await expect(
      recordWhatsappDeliveryStatus(client("moved").client, "h", {
        providerMessageId: "w",
        status: "read",
        errorCode: null,
      }),
    ).rejects.toMatchObject({ code: "unavailable" });
    await expect(
      completeWhatsappReply(client(null, { code: "23514" }).client, "o1", "tok", {
        outcome: "unknown",
        errorCode: "x",
      }),
    ).rejects.toMatchObject({ code: "invalid" });
  });
});
