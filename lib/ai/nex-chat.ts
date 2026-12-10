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

/**
 * A narrow quality guard for the live pilot's Instagram inquiry-conversion advice.
 * GLM Flash has previously invented Instagram features and video work the person
 * did not ask for. Keep its answer only when it addresses replies and follow-up.
 */
export function groundNexChatReply(messages: readonly NexChatTurn[], generated: string): string {
  const userText = messages
    .filter((message) => message.role === "user")
    .map((message) => message.text)
    .join(" ");
  const asksAboutConversions =
    /instagram/i.test(userText) &&
    /(consulta|mensaje|dm)/i.test(userText) &&
    /(conversion|convert|conviert|venta|cliente)/i.test(userText) &&
    /(prioriz|mejor|aument|poca|casi no)/i.test(userText);

  if (!asksAboutConversions) return generated;

  const addressesQueries = /\b(respond\w*|contest\w*|atend\w*|respuesta)\b/i.test(generated);
  const includesFollowUp = /\b(seguimiento|retom\w*|volver a escribir)\b/i.test(generated);
  const unsupportedDetails = [
    /\b(billetera|wallet|reels?|videos?|edici[oó]n)\b/i,
    /\b(whatsapp|telegram|facebook|tiktok|youtube|correo|email)\b/i,
    /\b(descuento|oferta|promoci[oó]n)\b/i,
    /\b\d+\s*(?:%|minutos?|horas?|d[ií]as?|semanas?|meses?)\b/i,
    /\b(respuesta autom[aá]tica|respuesta predeterminada|automatiz\w*)\b/i,
  ];
  const addsUnrequestedDetail = unsupportedDetails.some(
    (pattern) => pattern.test(generated) && !pattern.test(userText),
  );

  if (addressesQueries && includesFollowUp && !addsUnrequestedDetail) return generated;

  return "Esta semana prioriza atender mejor las consultas que ya recibes. Responde cada una con una pregunta breve para entender qué necesita la persona y ofrecerle un siguiente paso claro. Si queda pendiente, retómala después con un mensaje amable y registra si avanzó a compra. Puedes empezar así: «¡Hola! Gracias por escribirnos. ¿Qué estás buscando? Con gusto te ayudo.»";
}
