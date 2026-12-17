import type { BudgetStore } from "@/lib/contracts/ai-budget";
import type { EnvSource } from "@/lib/backend/env";
import type { NexChatTurn } from "@/lib/contracts/nex-chat";
import { LOCALE_LABELS, type Locale } from "@/lib/i18n/config";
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
  // The approved system prompt alone is ~3.4k UTF-8 bytes. This leaves room for normal
  // multi-turn chat while remaining below the registry's 32k context profile.
  inputCap: 16_000,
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
  locale?: Locale;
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
    system:
      instructions +
      (params.locale
        ? `\n\nLa interfaz está configurada en ${LOCALE_LABELS[params.locale]}. Escribe todas tus respuestas en ese idioma, aunque el último mensaje esté en otro idioma.`
        : ""),
    user: JSON.stringify({ conversation: params.messages }),
  };
  return { controlled, prompt };
}

/**
 * A narrow quality guard for the live pilot's Instagram inquiry-conversion advice.
 * GLM Flash has previously invented Instagram features and video work the person
 * did not ask for. Keep its answer only when it addresses replies and follow-up.
 */
export function groundNexChatReply(
  messages: readonly NexChatTurn[],
  generated: string,
  locale: Locale = "es",
): string {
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

  if (locale === "en")
    return "Start by handling the inquiries you already receive. Ask each person a brief question to understand what they need, then offer a clear next step. If a conversation is still open, follow up politely and note whether it led to a sale. You could say: “Hi! Thanks for reaching out. What are you looking for? I’m happy to help.”";
  if (locale === "fr")
    return "Commencez par mieux traiter les demandes que vous recevez déjà. Posez une courte question pour comprendre le besoin, puis proposez une prochaine étape claire. Si une demande reste en attente, relancez la personne avec courtoisie et notez si elle a abouti à une vente. Vous pouvez commencer ainsi : « Bonjour ! Merci de nous avoir écrit. Que recherchez-vous ? Je serais ravi de vous aider. »";
  if (locale === "de")
    return "Beginne damit, die Anfragen zu bearbeiten, die du bereits erhältst. Stelle eine kurze Frage, um den Bedarf zu verstehen, und schlage dann einen klaren nächsten Schritt vor. Wenn eine Anfrage offen bleibt, frage freundlich nach und halte fest, ob daraus ein Verkauf entstand. Ein möglicher Einstieg: „Hallo! Danke für deine Nachricht. Wonach suchst du? Ich helfe dir gern.“";
  if (locale === "it")
    return "Inizia a gestire meglio le richieste che ricevi già. Fai una breve domanda per capire di cosa ha bisogno la persona, poi proponi un passo successivo chiaro. Se una richiesta resta in sospeso, ricontatta la persona con gentilezza e annota se ha portato a una vendita. Puoi iniziare così: «Ciao! Grazie per averci scritto. Che cosa stai cercando? Sarò felice di aiutarti.»";
  if (locale === "pt")
    return "Comece atendendo melhor às solicitações que você já recebe. Faça uma pergunta breve para entender o que a pessoa precisa e ofereça um próximo passo claro. Se a conversa ficar pendente, retome o contato com gentileza e registre se houve uma venda. Você pode começar assim: “Olá! Obrigado por entrar em contato. O que você está procurando? Será um prazer ajudar.”";
  if (locale === "ja")
    return "まず、すでに届いている問い合わせへの対応を見直しましょう。相手の希望を知るために短い質問をし、次に何をすればよいかを明確に伝えます。返事がない場合は丁寧に再連絡し、購入につながったか記録します。たとえば「お問い合わせありがとうございます。何をお探しですか？喜んでお手伝いします。」と伝えられます。";
  if (locale === "zh")
    return "先把已经收到的咨询跟进好。用一个简短的问题了解对方的需求，再给出明确的下一步。如果对话还没有结果，可以礼貌地再次联系，并记录是否促成了销售。你可以这样开始：“你好，感谢联系。请问你在找什么？我很乐意帮忙。”";
  return "Esta semana prioriza atender mejor las consultas que ya recibes. Responde cada una con una pregunta breve para entender qué necesita la persona y ofrecerle un siguiente paso claro. Si queda pendiente, retómala después con un mensaje amable y registra si avanzó a compra. Puedes empezar así: «¡Hola! Gracias por escribirnos. ¿Qué estás buscando? Con gusto te ayudo.»";
}
