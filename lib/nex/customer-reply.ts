import {
  NEX_REPLY_LIMITS,
  buildNexCustomerReplyPrompt,
  parseNexCustomerReplyOutput,
  type NexCustomerReply,
  type NexCustomerReplyContext,
} from "@/lib/contracts/nex-customer-reply";

export type NexCustomerReplyResult = {
  source: "model" | "rules";
  reason: "not_configured" | "provider_error" | "invalid_output" | null;
  result: NexCustomerReply;
};
export type NexCustomerReplyDeps = {
  instructions: string;
  ask: (prompt: { system: string; user: string }) => Promise<string>;
};

const safeFallback: NexCustomerReply = {
  reply:
    "Gracias por escribirnos. Una persona del equipo revisará tu consulta antes de enviarte una respuesta con información confirmada.",
  status: "draft",
  requiresHumanApproval: true,
};

type StoredMessage = {
  direction: string;
  senderKind: string;
  contentType: string;
  body: string | null;
};

const recentThread = (messages: readonly StoredMessage[]) =>
  messages
    .filter((message) => message.contentType === "text" && typeof message.body === "string")
    .flatMap((message) => {
      const role =
        message.direction === "in" && message.senderKind === "contact"
          ? "customer"
          : message.direction === "out" &&
              (message.senderKind === "user" || message.senderKind === "nex")
            ? "business"
            : null;
      return role && message.body
        ? [{ role: role as "customer" | "business", text: message.body }]
        : [];
    })
    .slice(-NEX_REPLY_LIMITS.messages);

export type NexReplyContextProblem = "no_pending_customer_message" | "message_too_long";

/** Why there is no draft context, or null when there is one. A thread that waits for an answer but carries a message over the limit is NOT "nothing pending". */
export function nexCustomerReplyContextProblem(
  messages: readonly StoredMessage[],
): NexReplyContextProblem | null {
  const conversation = recentThread(messages);
  if (conversation.at(-1)?.role !== "customer") return "no_pending_customer_message";
  if (conversation.some((message) => message.text.length > NEX_REPLY_LIMITS.message))
    return "message_too_long";
  return conversation.some((message) => message.text.trim().length === 0)
    ? "no_pending_customer_message"
    : null;
}

/** Assemble only the recent persisted text messages. System events and non-text records are never sent to a model. Nothing is cut to fit: see the problem above. */
export function buildNexCustomerReplyContext(
  companyName: string,
  messages: readonly StoredMessage[],
): NexCustomerReplyContext | null {
  if (nexCustomerReplyContextProblem(messages)) return null;
  return { companyName, verifiedFacts: "", conversation: recentThread(messages) };
}

/** Draft one client-facing response. The caller supplies the controlled AI Gateway call; this function never sends or persists a message. */
export async function draftNexCustomerReply(
  input: NexCustomerReplyContext,
  deps?: NexCustomerReplyDeps,
): Promise<NexCustomerReplyResult> {
  if (!deps) return { source: "rules", reason: "not_configured", result: safeFallback };
  try {
    const completion = await deps.ask(buildNexCustomerReplyPrompt(input, deps.instructions));
    const result = parseNexCustomerReplyOutput(completion);
    if (!result) return { source: "rules", reason: "invalid_output", result: safeFallback };
    return { source: "model", reason: null, result };
  } catch {
    return { source: "rules", reason: "provider_error", result: safeFallback };
  }
}
