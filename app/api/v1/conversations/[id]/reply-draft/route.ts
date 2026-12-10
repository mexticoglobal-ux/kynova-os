import { getCloudflareContext } from "@opennextjs/cloudflare";
import { api, fail, invalid, ok, readBody } from "@/lib/api/handler";
import {
  createAiBudgetServerStore,
  createCustomerReplyCall,
  customerReplyActivationFor,
  customerReplyReadiness,
  customerReplyRequestId,
} from "@/lib/ai/customer-reply";
import type { WorkersAiBinding } from "@/lib/ai/types";
import { can, parseTenantId } from "@/lib/contracts/backend";
import { pendingCustomerReplyMessageId } from "@/lib/contracts/nex-customer-reply";
import {
  buildNexCustomerReplyContext,
  draftNexCustomerReply,
  nexCustomerReplyContextProblem,
} from "@/lib/nex/customer-reply";

export const dynamic = "force-dynamic";

// Prepares a customer reply from a persisted contact conversation. This endpoint never sends or persists the draft.
// The model remains off until its prompt/evals and the tenant budget are ready; the safe rules draft is still returned.
export const POST = api<{ id: string }>(async ({ db, userId, request }, { id }) => {
  const body = await readBody(request);
  if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid();
  const record = body as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== "tenantId")) return invalid();
  const tenantId = parseTenantId(record.tenantId);
  if (!tenantId || !parseTenantId(id)) return invalid();

  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);

  const conversation = (await db.listConversations(tenantId, "contact", 100)).find(
    (item) => item.id === id,
  );
  if (!conversation) return fail("not_found", 404);
  if (
    conversation.status === "closed" ||
    conversation.status === "handed_off" ||
    conversation.status === "quarantined"
  )
    return fail("conversation_unavailable", 409);

  const messages = await db.listMessages(id, 100);
  const context = buildNexCustomerReplyContext(membership.name, messages);
  if (!context)
    return fail(nexCustomerReplyContextProblem(messages) ?? "no_pending_customer_message", 409);
  const basedOnMessageId = pendingCustomerReplyMessageId(messages);
  if (!basedOnMessageId) return fail("no_pending_customer_message", 409);
  // an opted-out contact gets no draft: nothing is reserved and no model is asked
  if (await db.isReplyBlocked(id)) return fail("customer_opted_out", 409);

  const fallback = () => draftNexCustomerReply(context);
  const reply = async (drafted: Awaited<ReturnType<typeof fallback>>) =>
    ok({ conversationId: id, basedOnMessageId, ...drafted });
  // The prompt ships as draft and the activation is intentionally unset. Short-circuit before Cloudflare or budget access.
  if (!customerReplyActivationFor(process.env, tenantId)) return reply(await fallback());

  let workerEnv: { AI?: unknown; AI_GATEWAY_ID?: string };
  try {
    const cloudflare = await getCloudflareContext({ async: true });
    workerEnv = cloudflare.env as typeof workerEnv;
  } catch {
    return reply(await fallback());
  }
  const readiness = customerReplyReadiness(process.env, tenantId, Boolean(workerEnv.AI));
  if (!readiness.ready) return reply(await fallback());

  const call = createCustomerReplyCall({
    store: createAiBudgetServerStore(process.env),
    tenantId,
    requestedBy: userId,
    requestId: await customerReplyRequestId(tenantId, id, basedOnMessageId),
    context,
    env: process.env,
    executor: {
      workersAi: workerEnv.AI as WorkersAiBinding,
      gatewayId: workerEnv.AI_GATEWAY_ID ?? "default",
    },
  });
  if (
    !call ||
    !call.controlled.fits(call.prompt) ||
    !(await call.controlled.budget.reserve().catch(() => false))
  )
    return reply(await fallback());

  const drafted = await draftNexCustomerReply(context, {
    instructions: call.instructions,
    ask: () => call.controlled.ask(call.prompt),
  });
  return reply(drafted);
});
