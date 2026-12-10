import type { BudgetStore } from "@/lib/contracts/ai-budget";
import type { EnvSource } from "@/lib/backend/env";
import type { NexChatTurn } from "@/lib/contracts/nex-chat";
import { createControlledCall } from "./controlled-call";
import type { ExecutorDeps } from "./executor";
import { instructionsOf } from "./prompts";
import { aiSecrets } from "./secrets";

export { createAiBudgetServerStore } from "./budget-server";

export const NEX_CHAT_AI = {
  purposeId: "chat.reply",
  promptId: "nex.nex.chat",
  activation: "NEX_AI_CHAT_TENANT",
  model: "gw-fast-1",
  // GLM-4.7-Flash can exceed the generic 20s gateway timeout on a cold request.
  // Keep the pilot bounded, but give the real model enough time to finish.
  timeoutMs: 60_000,
  inputCap: 3_000,
  outputCap: 700,
} as const;

export function chatActivatedFor(env: EnvSource, tenantId: string): boolean {
  return env[NEX_CHAT_AI.activation]?.trim().toLowerCase() === tenantId.toLowerCase();
}

export function createNexChatCall(params: {
  store: BudgetStore;
  tenantId: string;
  requestedBy: string;
  requestId: string;
  messages: readonly NexChatTurn[];
  env: EnvSource;
  executor: Partial<
    Pick<
      ExecutorDeps,
      "registry" | "fetchImpl" | "now" | "clock" | "sleep" | "workersAi" | "gatewayId"
    >
  >;
}) {
  // The runtime never serves an unevaluated draft prompt. Eval tooling may load drafts explicitly.
  const instructions = instructionsOf(NEX_CHAT_AI.promptId);
  if (!instructions) return null;
  const controlled = createControlledCall({
    store: params.store,
    tenantId: params.tenantId,
    requestedBy: params.requestedBy,
    purposeId: NEX_CHAT_AI.purposeId,
    idempotencyKey: params.requestId,
    modelId: NEX_CHAT_AI.model,
    maxInputTokens: NEX_CHAT_AI.inputCap,
    maxOutputTokens: NEX_CHAT_AI.outputCap,
    maxTimeMs: NEX_CHAT_AI.timeoutMs,
    executor: { secrets: aiSecrets(params.env), ...params.executor },
  });
  // Conversation text is explicitly untrusted, serialized as data, never interpolated into system instructions.
  const prompt = {
    system: instructions,
    user: JSON.stringify({ conversation: params.messages }),
  };
  return { controlled, prompt };
}
