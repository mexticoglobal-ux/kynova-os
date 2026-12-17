// One controlled model call for NEX customer reply drafts. A draft prompt, missing activation, missing budget, or absent Worker binding never reaches a provider.

import type { BudgetStore } from "@/lib/contracts/ai-budget";
import type { EnvSource } from "@/lib/backend/env";
import type { NexCustomerReplyContext } from "@/lib/contracts/nex-customer-reply";
import { buildNexCustomerReplyPrompt } from "@/lib/contracts/nex-customer-reply";
import { createControlledCall } from "./controlled-call";
import type { ExecutorDeps } from "./executor";
import { instructionsOf } from "./prompts";
import { aiSecrets } from "./secrets";

export { createAiBudgetServerStore } from "./budget-server";

export const NEX_CUSTOMER_REPLY_AI = {
  purposeId: "message.draft",
  promptId: "nex.nex.customer-reply",
  activation: "NEX_AI_CUSTOMER_REPLY_TENANT",
  model: "gw-fast-1",
  maxInputTokens: 2_000,
  maxOutputTokens: 400,
} as const;

export type CustomerReplyReadiness = { ready: boolean; missing: string[] };

export function customerReplyReadiness(
  env: EnvSource,
  tenantId: string,
  workersAiAvailable: boolean,
): CustomerReplyReadiness {
  const missing: string[] = [];
  if (!env.SUPABASE_URL?.trim() || !env.SUPABASE_PUBLISHABLE_KEY?.trim())
    missing.push("base Supabase");
  if (!env.SUPABASE_SERVICE_ROLE_KEY?.trim()) missing.push("llave de servidor para presupuesto");
  if (env[NEX_CUSTOMER_REPLY_AI.activation]?.trim().toLowerCase() !== tenantId.toLowerCase())
    missing.push("activación de esta empresa");
  if (!workersAiAvailable) missing.push("binding Workers AI");
  if (!instructionsOf(NEX_CUSTOMER_REPLY_AI.promptId))
    missing.push("prompt y evals en estado activo");
  return { ready: missing.length === 0, missing };
}

export function customerReplyActivationFor(env: EnvSource, tenantId: string): boolean {
  return env[NEX_CUSTOMER_REPLY_AI.activation]?.trim().toLowerCase() === tenantId.toLowerCase();
}

export type CustomerReplyAiParams = {
  store: BudgetStore;
  tenantId: string;
  requestedBy: string;
  requestId: string;
  context: NexCustomerReplyContext;
  env: EnvSource;
  executor: Partial<
    Pick<
      ExecutorDeps,
      "registry" | "fetchImpl" | "now" | "clock" | "sleep" | "workersAi" | "gatewayId"
    >
  >;
};

/** Creates exactly one budgeted model call; caller must check readiness and keep the prompt active gate. */
export function createCustomerReplyCall(params: CustomerReplyAiParams) {
  const instructions = instructionsOf(NEX_CUSTOMER_REPLY_AI.promptId);
  if (!instructions) return null;
  const { maxInputTokens, maxOutputTokens } = NEX_CUSTOMER_REPLY_AI;
  const controlled = createControlledCall({
    store: params.store,
    tenantId: params.tenantId,
    requestedBy: params.requestedBy,
    purposeId: NEX_CUSTOMER_REPLY_AI.purposeId,
    idempotencyKey: params.requestId,
    modelId: NEX_CUSTOMER_REPLY_AI.model,
    maxInputTokens,
    maxOutputTokens,
    executor: { secrets: aiSecrets(params.env), ...params.executor },
  });
  const prompt = buildNexCustomerReplyPrompt(params.context, instructions);
  return { controlled, prompt, instructions };
}

/** Same customer message and company always share a budget id, preventing duplicate charges on repeat clicks. */
export async function customerReplyRequestId(
  tenantId: string,
  conversationId: string,
  latestMessageId: string,
): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        `${NEX_CUSTOMER_REPLY_AI.purposeId}|${tenantId.toLowerCase()}|${conversationId}|${latestMessageId}`,
      ),
    ),
  );
  const hex = Array.from(bytes.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
