"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, MessageSquareText, RefreshCw } from "lucide-react";
import { useSession } from "@/components/session/SessionProvider";
import { apiFetch, errorMessage } from "@/lib/api/client";
import type { ConversationDto, MessageDto } from "@/lib/contracts/backend";
import {
  NEX_REPLY_LIMITS,
  pendingCustomerReplyMessageId,
} from "@/lib/contracts/nex-customer-reply";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { Skeleton } from "@/components/ui/Skeleton";

type Draft = {
  conversationId: string;
  basedOnMessageId: string;
  result: { reply: string; requiresHumanApproval: true };
  source: "rules" | "model";
  reason?: string;
};
/** The reply under review for one message of one conversation. `sending` while a request or a decision is on its way. */
type ApprovalState = {
  text: string;
  requestId?: string;
  status?: "pending" | "queued" | "expired" | "blocked";
  blockedReason?: string;
  sending?: boolean;
};
const approvalKey = (conversationId: string, basis: string) => `${conversationId}:${basis}`;

/** The server answers every rule it enforces with the same few codes, so the sentence names what can have changed without claiming which. */
function approvalRefusal(step: "request" | "approve", code: string): string {
  if (code === "forbidden" || code === "unauthorized")
    return `${errorMessage(code)} No se envió nada.`;
  if (code === "customer_opted_out")
    return "El cliente pidió que no le escribamos. NEX bloqueó la respuesta y no se envió nada.";
  if (code === "reply_retry_limit")
    return "Esta respuesta ya alcanzó el límite de nuevos intentos de aprobación. Revisa la conversación con tu equipo.";
  if (code === "window_expired")
    return "La ventana de WhatsApp venció. NEX no puede pedir aprobación ni enviar esta respuesta; espera un nuevo mensaje del cliente.";
  if (code === "whatsapp_not_ready")
    return "La conexión de WhatsApp no está lista. Configúrala antes de solicitar otra aprobación.";
  if (code === "recipient_changed")
    return "El número de WhatsApp del cliente cambió. Actualiza la conversación antes de continuar.";
  if (code === "conversation_unavailable")
    return "La conversación ya no admite respuestas. No se envió nada.";
  if (code === "invalid" || code === "conflict" || code === "not_found")
    return `No se pudo ${step === "request" ? "solicitar la aprobación" : "aprobar"}: pudo llegar otro mensaje, cambiar el estado de la conversación, cerrarse la ventana de 24 horas, haber una baja del cliente o estar ya decidida. No se envió nada.`;
  return step === "request"
    ? "No pudimos confirmar la solicitud de aprobación. WhatsApp no envía nada todavía: revisa el historial antes de reintentar."
    : "No pudimos confirmar si la respuesta quedó en cola. WhatsApp no envía nada todavía: revisa el historial antes de reintentar.";
}

/** Draft refusals a person needs to tell apart; every other code keeps the general sentence of the API client. */
const DRAFT_REFUSALS: Readonly<Record<string, string>> = {
  message_too_long: `Un mensaje reciente de esta conversación supera los ${NEX_REPLY_LIMITS.message} caracteres, así que NEX no preparó un borrador. El texto completo sigue en el historial y no se envió nada: revísalo y prepara la respuesta con tu equipo.`,
  no_pending_customer_message:
    "No hay un mensaje de texto del cliente pendiente de respuesta. No se envió nada.",
  conversation_unavailable:
    "Esta conversación ya no admite borradores: está cerrada, en manos de una persona o retenida para revisión. No se envió nada.",
  customer_opted_out:
    "El cliente pidió que no le escribamos. NEX bloqueó el borrador y no se envió nada.",
};

const STATUS_LABELS: Readonly<Record<string, string>> = {
  open: "Abierta",
  waiting: "En espera",
  handed_off: "En manos de una persona",
  closed: "Cerrada",
  quarantined: "Retenida para revisión",
};
const SAFE_REPROPOSAL_CODES = new Set([
  "attempts_exhausted",
  "provider_rejected",
  "recipient_changed",
]);
const WAIT_FOR_CUSTOMER_CODES = new Set([
  "conversation_unavailable",
  "window_expired",
  "whatsapp_not_ready",
]);
const BLOCKED_REQUEST_CODES = new Set([
  "customer_opted_out",
  "reply_retry_limit",
  "conversation_unavailable",
  "window_expired",
  "whatsapp_not_ready",
]);
function blockedApprovalNotice(code: string | undefined): string {
  if (code === "customer_opted_out")
    return "El cliente pidió la baja. NEX no preparará ni enviará respuestas para esta conversación.";
  if (code === "reply_retry_limit")
    return "Se alcanzó el límite de aprobaciones para este mensaje. No se abrirá otro intento.";
  if (code === "window_expired")
    return "La ventana de WhatsApp venció. Espera un mensaje nuevo del cliente para continuar.";
  if (code === "whatsapp_not_ready")
    return "La conexión de WhatsApp no está lista. Configúrala antes de continuar.";
  return "La conversación ya no admite esta respuesta. Actualiza el historial antes de continuar.";
}
/** What an outgoing WhatsApp reply says in the history. Unknown outcomes never look like a confirmed failure. */
function deliveryNote(message: MessageDto): string | null {
  if (message.direction !== "out") return null;
  if (message.deliveryStatus === "queued") return "En cola, todavía no enviado";
  if (message.deliveryStatus !== "failed") return null;
  if (message.errorCode === "opted_out" || message.errorCode === "customer_opted_out")
    return "Cancelado por la baja del cliente. NEX no volverá a escribirle.";
  if (message.customerReply && message.errorCode === "window_expired")
    return "La ventana de WhatsApp venció. Espera un mensaje nuevo del cliente.";
  if (message.customerReply && message.errorCode === "whatsapp_not_ready")
    return "WhatsApp no está configurado. Conecta la cuenta antes de preparar otra respuesta.";
  if (message.customerReply && message.errorCode === "conversation_unavailable")
    return "La conversación ya no admite respuestas. Actualiza su estado antes de continuar.";
  if (message.customerReply && message.errorCode && SAFE_REPROPOSAL_CODES.has(message.errorCode))
    return "No se completó el envío. Si la conversación aún admite otro intento, puedes preparar una respuesta nueva; volverá a requerir aprobación humana.";
  return "Resultado de envío no confirmado. Verifica WhatsApp antes de intentar otra vez.";
}
/** The states in which NEX prepares nothing (the draft route refuses them too), said before anyone asks. */
const NO_DRAFT_STATES: Readonly<Record<string, string>> = {
  closed: "Esta conversación está cerrada. NEX no prepara borradores para ella.",
  handed_off:
    "Esta conversación está en manos de una persona del equipo. NEX no prepara borradores para ella.",
  quarantined:
    "Esta conversación está retenida para revisión. NEX no prepara borradores para ella.",
};

/** The draft of one conversation, tied to the last message it answers. `value` is null while it is being prepared. */
type DraftEntry = { basis: string; value: Draft | null };

export function CustomerInbox() {
  const session = useSession();
  const tenantId = session.mode === "backend" ? session.tenantId : null;
  // one inbox per company: changing company starts empty, and what the previous one was still loading has nowhere to land
  return <Inbox key={tenantId ?? "demo"} />;
}

function Inbox() {
  const session = useSession();
  const tenantId = session.mode === "backend" ? session.tenantId : null;
  const canWrite = session.mode === "backend" && session.can("write");
  const canApprove = session.mode === "backend" && session.can("admin");
  const [conversations, setConversations] = useState<ConversationDto[] | null>(null);
  /** null until the history of the open conversation arrives */
  const [messages, setMessages] = useState<MessageDto[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Readonly<Record<string, DraftEntry>>>({});
  const [approvals, setApprovals] = useState<Readonly<Record<string, ApprovalState>>>({});
  const [optedOut, setOptedOut] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  /** conversations whose history on screen is known to be outdated: nothing is asked or approved against it until it is read again */
  const [stale, setStale] = useState<Readonly<Record<string, boolean>>>({});
  /** the message waiting for an answer in the open conversation, readable by an answer that arrives later */
  const latestRef = useRef<string | null>(null);
  // A request may answer after the person moved on. `reading` counts every history read and every change of the open conversation, and `listing` every list request:
  // an answer that belongs to an older count is dropped. A draft is kept under its own conversation, so it can never appear under another one.
  const reading = useRef(0);
  const openId = useRef<string | null>(null);
  const listing = useRef(0);
  /** per conversation, the message the newest draft request answers: an older request's answer is ignored */
  const asked = useRef(new Map<string, string>());

  /** Leaves the open conversation, for another one or for none. */
  const select = useCallback((id: string | null) => {
    openId.current = id;
    latestRef.current = null;
    reading.current += 1;
    setActiveId(id);
    setMessages(null);
  }, []);

  const loadConversations = useCallback(
    async (keepError = false) => {
      if (!tenantId) return;
      const turn = ++listing.current;
      if (!keepError) setError(null);
      const result = await apiFetch<{ conversations: ConversationDto[] }>(
        `/api/v1/conversations?tenantId=${tenantId}&kind=contact`,
      );
      if (turn !== listing.current) return;
      if (!result.ok) return setError(errorMessage(result.error));
      setConversations(result.data.conversations);
      if (
        openId.current &&
        !result.data.conversations.some((conversation) => conversation.id === openId.current)
      )
        select(null);
    },
    [tenantId, select],
  );

  // the list is also read again whenever another conversation is opened
  useEffect(() => {
    void loadConversations();
  }, [loadConversations, activeId]);

  const readHistory = useCallback(async (id: string): Promise<"read" | "failed" | "superseded"> => {
    const turn = ++reading.current;
    setError(null);
    const result = await apiFetch<{ messages: MessageDto[] }>(
      `/api/v1/conversations/${id}/messages`,
    );
    if (turn !== reading.current) return "superseded";
    if (!result.ok) {
      setError(errorMessage(result.error));
      return "failed";
    }
    latestRef.current = pendingCustomerReplyMessageId(result.data.messages);
    setMessages(result.data.messages);
    const last = result.data.messages.at(-1);
    const retryBasis = latestRef.current;
    if (
      last?.direction === "out" &&
      last.customerReply &&
      last.deliveryStatus === "failed" &&
      retryBasis
    ) {
      // Drop the old local draft/approval only when the database proves the send did not happen.
      setDrafts((all) => {
        if (all[id]?.basis !== retryBasis) return all;
        const next = { ...all };
        delete next[id];
        return next;
      });
      setApprovals((all) => {
        const next = { ...all };
        delete next[approvalKey(id, retryBasis)];
        return next;
      });
    }
    setStale((all) => ({ ...all, [id]: false }));
    return "read";
  }, []);

  /** The server says what is on screen may no longer hold: read it again and only then explain, without claiming a refresh that did not happen. */
  async function rereadAndExplain(id: string, explain: (read: boolean) => string) {
    setStale((all) => ({ ...all, [id]: true }));
    const outcome = await readHistory(id);
    if (outcome === "superseded" || openId.current !== id) return;
    void loadConversations(true);
    setError(explain(outcome === "read"));
  }

  /** Opening the conversation that is already open only reads its history again: what is on screen stays until the answer arrives. */
  async function openConversation(id: string) {
    if (openId.current !== id) select(id);
    await readHistory(id);
  }

  const refresh = useCallback(async () => {
    void loadConversations();
    if (openId.current) await readHistory(openId.current);
  }, [loadConversations, readHistory]);

  // Keep the selected conversation current without polling in a hidden tab. Every history read
  // uses the same sequence guard as manual refresh, so an older response cannot replace newer state.
  useEffect(() => {
    if (!tenantId) return;
    const poll = () => {
      if (document.visibilityState !== "visible") return;
      void loadConversations(true);
      if (openId.current) void readHistory(openId.current);
    };
    const interval = window.setInterval(poll, 30_000);
    document.addEventListener("visibilitychange", poll);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [tenantId, activeId, loadConversations, readHistory]);

  const latest = messages ? pendingCustomerReplyMessageId(messages) : null;
  const lastMessage = messages?.at(-1);
  const waitForCustomer =
    lastMessage?.direction === "out" &&
    lastMessage.customerReply === true &&
    lastMessage.deliveryStatus === "failed" &&
    typeof lastMessage.errorCode === "string" &&
    WAIT_FOR_CUSTOMER_CODES.has(lastMessage.errorCode);
  const entry = activeId ? drafts[activeId] : undefined;
  /** the draft, ready or on its way, that answers the message now at the end of the thread */
  const current = entry && entry.basis === latest ? entry : undefined;
  const draft = current?.value ?? null;
  const preparing = current !== undefined && current.value === null;
  const key = activeId && latest ? approvalKey(activeId, latest) : null;
  const approval = key ? approvals[key] : undefined;
  const replyText = approval?.text ?? draft?.result.reply ?? "";
  const locked =
    approval?.sending === true || approval?.status === "pending" || approval?.status === "queued";
  const outdated = activeId ? stale[activeId] === true : false;
  const active = conversations?.find((conversation) => conversation.id === activeId) ?? null;
  const noDraft = active ? NO_DRAFT_STATES[active.status] : undefined;
  /** the database only accepts a request or a decision for an open conversation */
  const notOpen = active !== null && active.status !== "open";
  const approvalHeld = notOpen || outdated;

  const keep = (at: string, value: ApprovalState) =>
    setApprovals((all) => ({ ...all, [at]: value }));
  /** An approval refused or unconfirmed matters only while the same message is still on screen. */
  async function approvalFailed(
    id: string,
    basis: string,
    step: "request" | "approve",
    code: string,
  ) {
    if (openId.current !== id || latestRef.current !== basis) return;
    if (code === "customer_opted_out") setOptedOut((all) => ({ ...all, [id]: true }));
    if (step === "request" && BLOCKED_REQUEST_CODES.has(code)) {
      const at = approvalKey(id, basis);
      setApprovals((all) => ({
        ...all,
        [at]: { ...(all[at] ?? { text: "" }), status: "blocked", blockedReason: code },
      }));
    }
    await rereadAndExplain(
      id,
      (read) =>
        `${approvalRefusal(step, code)}${read ? "" : " No pude actualizar el historial: pulsa Actualizar antes de reintentar."}`,
    );
  }

  async function requestApproval() {
    if (
      !activeId ||
      !tenantId ||
      !key ||
      !draft ||
      !canWrite ||
      locked ||
      approvalHeld ||
      !replyText.trim()
    )
      return;
    const id = activeId;
    const at = key;
    const expectedInboundMessageId = draft.basedOnMessageId;
    const text = replyText.trim();
    setError(null);
    keep(at, { text, sending: true });
    const result = await apiFetch<{ approvalRequestId: string }>(
      `/api/v1/conversations/${id}/reply-approval`,
      { body: { tenantId, expectedInboundMessageId, text } },
    );
    // kept under its own message: it survives a visit to another customer and never lands on a newer message
    keep(
      at,
      result.ok ? { text, requestId: result.data.approvalRequestId, status: "pending" } : { text },
    );
    if (!result.ok) await approvalFailed(id, expectedInboundMessageId, "request", result.error);
  }

  async function approveAndQueue() {
    if (
      !activeId ||
      !latest ||
      !key ||
      !approval?.requestId ||
      approval.status !== "pending" ||
      approval.sending ||
      !canApprove ||
      approvalHeld
    )
      return;
    const id = activeId;
    const basis = latest;
    const at = key;
    const waiting = approval;
    setError(null);
    keep(at, { ...waiting, sending: true });
    const result = await apiFetch<{ status: string; sent: false }>(
      `/api/v1/approvals/${waiting.requestId}/customer-reply`,
      { body: { approve: true } },
    );
    const status = !result.ok
      ? undefined
      : result.data.status === "approved_queued_not_sent"
        ? "queued"
        : result.data.status === "expired"
          ? "expired"
          : undefined;
    keep(at, status ? { ...waiting, status } : waiting);
    if (!status)
      await approvalFailed(id, basis, "approve", result.ok ? "unavailable" : result.error);
  }

  async function prepareDraft() {
    // one request per message: nothing is asked while a draft for it exists or is on its way
    if (!activeId || !tenantId || !canWrite || !latest || current || outdated || optedOut[activeId])
      return;
    const id = activeId;
    const basis = latest;
    asked.current.set(id, basis);
    setError(null);
    setDrafts((all) => ({ ...all, [id]: { basis, value: null } }));
    const result = await apiFetch<Draft>(`/api/v1/conversations/${id}/reply-draft`, {
      body: { tenantId },
    });
    if (asked.current.get(id) !== basis) return;
    if (
      result.ok &&
      (result.data.conversationId !== id || result.data.basedOnMessageId !== basis)
    ) {
      setDrafts((all) => {
        if (all[id]?.basis !== basis) return all;
        const next = { ...all };
        delete next[id];
        return next;
      });
      if (openId.current === id) {
        await rereadAndExplain(id, (read) =>
          read
            ? "Llegó otro mensaje mientras NEX preparaba la respuesta. Actualicé el historial; vuelve a preparar el borrador para contestar el mensaje más reciente."
            : "Llegó otro mensaje mientras NEX preparaba la respuesta y no pude actualizar el historial. Pulsa Actualizar antes de volver a prepararla.",
        );
      }
      return;
    }
    setDrafts((all) => {
      const next = { ...all };
      if (result.ok) next[id] = { basis, value: result.data };
      else delete next[id]; // a failed request can be tried again
      return next;
    });
    if (result.ok || openId.current !== id) return;
    if (result.error === "customer_opted_out") setOptedOut((all) => ({ ...all, [id]: true }));
    setError(DRAFT_REFUSALS[result.error] ?? errorMessage(result.error));
    // the state changed since the list was read: read it again without erasing the explanation
    if (result.error === "conversation_unavailable") void loadConversations(true);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        icon={Bot}
        eyebrow="NEX · Atención al cliente"
        title="Bandeja de conversaciones"
        subtitle="NEX organiza el contexto y prepara respuestas para revisión. La bandeja se actualiza cada 30 segundos; toda respuesta requiere aprobación humana."
        actions={
          <Button onClick={() => void refresh()}>
            <RefreshCw aria-hidden className="h-4 w-4" />
            Actualizar
          </Button>
        }
      />
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning"
        >
          {error}
        </p>
      )}
      {!tenantId ? (
        <Card className="p-5 text-sm text-ink-soft">
          Inicia sesión en una empresa con base de datos para ver sus conversaciones.
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(16rem,0.8fr)_minmax(0,1.5fr)]">
          <Card as="section" className="p-4" aria-label="Conversaciones de clientes">
            <h2 className="mb-3 font-medium">Clientes</h2>
            {conversations === null ? (
              <div className="space-y-2" aria-busy="true">
                <Skeleton className="h-14" />
                <Skeleton className="h-14" />
              </div>
            ) : conversations.length === 0 ? (
              <EmptyState icon={MessageSquareText} title="Todavía no hay conversaciones">
                Cuando llegue un mensaje a un canal conectado, aparecerá aquí.
              </EmptyState>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <button
                      type="button"
                      onClick={() => void openConversation(conversation.id)}
                      aria-current={activeId === conversation.id ? "true" : undefined}
                      className={`w-full rounded-xl p-3 text-left transition ${activeId === conversation.id ? "bg-primary/10 text-ink" : "hover:bg-raised"}`}
                    >
                      <span className="block truncate font-medium">
                        {conversation.contactName || conversation.title || "Cliente"}
                      </span>
                      <span className="mt-1 block text-xs text-ink-muted">
                        {STATUS_LABELS[conversation.status] ?? conversation.status}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card as="section" className="min-h-80 p-4 sm:p-5" aria-label="Detalle de conversación">
            {!active ? (
              <EmptyState icon={MessageSquareText} title="Elige una conversación">
                El historial del cliente y las herramientas de NEX aparecerán aquí.
              </EmptyState>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-soft pb-4">
                  <div>
                    <h2 className="font-medium">
                      {active.contactName || active.title || "Conversación"}
                    </h2>
                    <p className="text-xs text-ink-muted">
                      NEX no envía mensajes sin aprobación humana.
                    </p>
                  </div>
                  {canWrite && !noDraft && (
                    <Button
                      variant="primary"
                      onClick={() => void prepareDraft()}
                      disabled={
                        !latest ||
                        current !== undefined ||
                        outdated ||
                        optedOut[active.id] === true ||
                        waitForCustomer
                      }
                    >
                      {preparing
                        ? "Preparando…"
                        : draft
                          ? "Borrador listo"
                          : "Preparar respuesta con NEX"}
                    </Button>
                  )}
                </div>
                {noDraft && (
                  <p
                    role="status"
                    className="mt-4 rounded-xl border border-line bg-raised p-3 text-sm text-ink-soft"
                  >
                    {noDraft}
                  </p>
                )}
                {optedOut[active.id] && (
                  <p
                    role="status"
                    className="mt-4 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning"
                  >
                    El cliente pidió la baja. NEX no prepara ni envía respuestas para esta
                    conversación.
                  </p>
                )}
                <ol
                  className="my-4 max-h-[50vh] space-y-3 overflow-y-auto"
                  aria-label="Historial de mensajes"
                >
                  {(messages ?? []).map((message) => (
                    <li
                      key={message.id}
                      className={`max-w-[90%] whitespace-pre-wrap rounded-xl p-3 text-sm ${message.direction === "in" ? "bg-raised" : "ml-auto border border-line bg-surface"}`}
                    >
                      <span className="mb-1 block text-xs text-ink-muted">
                        {message.senderKind === "contact"
                          ? "Cliente"
                          : message.senderKind === "nex"
                            ? "NEX"
                            : message.senderKind === "system"
                              ? "Sistema"
                              : "Equipo"}
                        {deliveryNote(message) ? ` · ${deliveryNote(message)}` : ""}
                      </span>
                      {message.body ||
                        (message.contentType === "text"
                          ? "(mensaje vacío)"
                          : `(${message.contentType})`)}
                    </li>
                  ))}
                </ol>
                {draft && (
                  <section
                    className="rounded-xl border border-accent/40 bg-accent/5 p-4"
                    aria-label="Borrador de NEX"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium">Borrador de NEX</h3>
                      <Badge tone={draft.source === "model" ? "success" : "neutral"}>
                        {draft.source === "model" ? "IA" : "Resguardo básico"}
                      </Badge>
                      <Badge tone="warning">Revisión humana obligatoria</Badge>
                    </div>
                    <label className="mt-3 block text-sm font-medium" htmlFor="nex-reply-text">
                      Respuesta para el cliente
                    </label>
                    <textarea
                      id="nex-reply-text"
                      className="mt-2 min-h-28 w-full rounded-xl border border-line bg-surface p-3 text-sm text-ink"
                      maxLength={NEX_REPLY_LIMITS.reply}
                      disabled={locked}
                      value={replyText}
                      onChange={(event) => {
                        if (key && !locked) keep(key, { text: event.target.value });
                      }}
                    />
                    {draft.reason === "not_configured" && (
                      <p className="mt-3 text-xs text-ink-muted">
                        La IA de atención aún no está conectada; este texto es un resguardo, no una
                        respuesta generada por IA.
                      </p>
                    )}
                    {notOpen && (
                      <p className="mt-3 text-xs text-ink-muted">
                        La aprobación solo se puede pedir y decidir con la conversación abierta.
                      </p>
                    )}
                    {approval?.status === "queued" ? (
                      <p role="status" className="mt-3 text-sm text-warning">
                        Aprobada y en cola. No se envió: el envío automático de WhatsApp está
                        desactivado.
                      </p>
                    ) : approval?.status === "expired" ? (
                      <p role="status" className="mt-3 text-sm text-warning">
                        La aprobación venció porque cambió el estado o la ventana de WhatsApp. No se
                        envió nada; edita la respuesta para solicitar una nueva revisión.
                      </p>
                    ) : approval?.status === "blocked" ? (
                      <p role="status" className="mt-3 text-sm text-warning">
                        {blockedApprovalNotice(approval.blockedReason)}
                      </p>
                    ) : (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {approval?.status === "pending" ? (
                          <>
                            <p role="status" className="w-full text-sm text-ink-soft">
                              Pendiente de aprobación humana. No se envió nada.
                            </p>
                            {canApprove && (
                              <Button
                                variant="primary"
                                onClick={() => void approveAndQueue()}
                                disabled={approval.sending === true || approvalHeld}
                              >
                                {approval.sending ? "Aprobando…" : "Aprobar y poner en cola"}
                              </Button>
                            )}
                          </>
                        ) : (
                          <Button
                            onClick={() => void requestApproval()}
                            disabled={!canWrite || locked || approvalHeld || !replyText.trim()}
                          >
                            {approval?.sending ? "Solicitando…" : "Solicitar aprobación humana"}
                          </Button>
                        )}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
