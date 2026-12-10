import { api, fail, invalid, ok, readBody } from "@/lib/api/handler";
import { can, parseTenantId } from "@/lib/contracts/backend";

export const dynamic = "force-dynamic";

// Saves the edited response as a pending approval. Nothing is sent or queued until an administrator decides it.
export const POST = api<{ id: string }>(async ({ db, request }, { id }) => {
  const body = await readBody(request);
  if (!body || typeof body !== "object" || Array.isArray(body)) return invalid();
  const input = body as Record<string, unknown>;
  if (
    Object.keys(input).some(
      (key) => !["tenantId", "expectedInboundMessageId", "text"].includes(key),
    )
  )
    return invalid();
  const tenantId = parseTenantId(input.tenantId);
  const expectedInboundMessageId = parseTenantId(input.expectedInboundMessageId);
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (
    !tenantId ||
    !parseTenantId(id) ||
    !expectedInboundMessageId ||
    text.length < 1 ||
    text.length > 1200
  )
    return invalid();

  const session = await db.bootstrap();
  const member = session.memberships.find((item) => item.tenantId === tenantId);
  if (!member || !can(member.role, "write")) return fail("forbidden", 403);
  const approvalRequestId = await db.requestCustomerReplyApproval(
    id,
    expectedInboundMessageId,
    text,
  );
  return ok({ approvalRequestId, status: "pending_human_approval", sent: false }, 201);
});
