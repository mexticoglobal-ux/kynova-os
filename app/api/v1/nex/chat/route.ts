import { getCloudflareContext } from "@opennextjs/cloudflare";
import { api, fail, ok, readBody } from "@/lib/api/handler";
import { can } from "@/lib/contracts/backend";
import { parseNexChatInput, parseNexChatOutput } from "@/lib/contracts/nex-chat";
import {
  chatActivatedFor,
  createAiBudgetServerStore,
  createNexChatCall,
  groundNexChatReply,
  NEX_CHAT_AI,
} from "@/lib/ai/nex-chat";
import type { WorkersAiBinding } from "@/lib/ai/types";

export const dynamic = "force-dynamic";

/** Real NEX chat for one explicitly selected Preview tenant. No tools or business records are exposed to the model. */
export const POST = api(async ({ db, userId, request }) => {
  const input = parseNexChatInput(await readBody(request));
  if (!input) return fail("invalid_request", 400);

  const session = await db.bootstrap();
  const membership = session.memberships.find((row) => row.tenantId === input.tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);

  let workerEnv: { AI?: unknown; AI_GATEWAY_ID?: string };
  let env: Readonly<Record<string, string | undefined>>;
  try {
    const context = await getCloudflareContext({ async: true });
    workerEnv = context.env as typeof workerEnv;
    const stringBindings = Object.fromEntries(
      Object.entries(context.env).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
    env = { ...process.env, ...stringBindings };
  } catch {
    return fail("not_configured", 503);
  }
  if (!chatActivatedFor(env, input.tenantId)) return fail("not_configured", 503);
  if (!workerEnv.AI) return fail("not_configured", 503);

  const call = createNexChatCall({
    store: createAiBudgetServerStore(env),
    tenantId: input.tenantId,
    requestedBy: userId,
    requestId: input.requestId,
    messages: input.messages,
    locale: input.locale,
    env,
    executor: {
      workersAi: workerEnv.AI as WorkersAiBinding,
      gatewayId: workerEnv.AI_GATEWAY_ID ?? "default",
    },
  });
  if (!call) return fail("not_configured", 503);
  if (!call.controlled.fits(call.prompt)) return fail("input_too_large", 413);
  if (!(await call.controlled.budget.reserve().catch(() => false)))
    return fail("budget_unavailable", 429);

  let raw: string;
  try {
    raw = await call.controlled.ask(call.prompt);
  } catch {
    // Never log the prompt, answer, tenant identifier, or raw provider payload.
    const report = call.controlled.report?.();
    console.warn("NEX Workers AI call failed", {
      failureKind: report?.failureKind ?? "unknown",
      providerCalls: report?.providerCalls,
      reservation: report?.reservation,
    });
    return fail("ai_unavailable", 502);
  }
  const reply = parseNexChatOutput(raw);
  if (!reply) return fail("invalid_ai_response", 502);
  return ok({
    reply: groundNexChatReply(input.messages, reply, input.locale),
    source: "workers-ai",
    model: NEX_CHAT_AI.model,
  });
});
