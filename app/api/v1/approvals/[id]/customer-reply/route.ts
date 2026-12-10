import { api, invalid, ok, readBody } from "@/lib/api/handler";
import { parseDecisionInput, parseTenantId } from "@/lib/contracts/backend";

export const dynamic = "force-dynamic";

// The database revalidates the admin role, WhatsApp window, latest inbound message and recipient atomically.
// On approval it creates a queued message and outbox entry only. No provider call is made here.
export const POST = api<{ id: string }>(async ({ db, request }, { id }) => {
  const decision = parseDecisionInput(await readBody(request));
  if (!decision || !parseTenantId(id)) return invalid();
  const status = await db.decideCustomerReplyApproval(id, decision.approve, decision.note);
  return ok({ status, sent: false });
});
