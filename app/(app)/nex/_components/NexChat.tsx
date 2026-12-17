"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { AnimatePresence, m as motion } from "framer-motion";
import {
  Bot,
  Building2,
  ClipboardList,
  History,
  Lightbulb,
  Mail,
  Megaphone,
  MessageSquarePlus,
  MessageSquareText,
  Receipt,
  SendHorizontal,
  Sparkles,
  Target,
  Trash2,
} from "lucide-react";
import { askNex } from "@/lib/nex";
import type { Message } from "@/types";
import { useI18n } from "@/components/i18n/I18nProvider";
import { DRAFT_MARK, historyTitleOf } from "@/lib/first-work";
import { AssessmentFlow } from "./AssessmentFlow";
import { FirstWorkFlow } from "./FirstWorkFlow";
import { useConversations } from "./useConversations";
import { buttonClass } from "@/components/ui/Button";
import { IconBadge } from "@/components/ui/IconBadge";
import { useSession } from "@/components/session/SessionProvider";
import { apiFetch, errorMessage } from "@/lib/api/client";
import { nexChatRequestId } from "@/lib/contracts/nex-chat";

const QUICK_ACTION_ICONS = [Mail, Megaphone, Receipt, Building2];

// A saved draft shows its kind (read from its text once it is loaded); everything else keeps its title.
const titleOf = (conversation: {
  title: string;
  loaded: boolean;
  messages: readonly { text: string }[];
}): string => {
  const first = conversation.loaded ? conversation.messages[0]?.text : undefined;
  return (first ? historyTitleOf(first) : null) ?? conversation.title;
};

export function NexChat() {
  const { m, locale } = useI18n();
  const session = useSession();
  const { conversations, active, activeId, setActiveId, appendMessage, remove, newId, syncError } =
    useConversations();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [failureMessage, setFailureMessage] = useState<string | null>(null);
  const [assessing, setAssessing] = useState(false);
  const [firstWork, setFirstWork] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messages = active?.messages ?? [];

  useEffect(() => {
    // The empty state must stay scrolled to the top so its title is visible.
    if (messages.length === 0 && !busy) return;
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    // activeId: opening another conversation from the history must also land on its latest message.
  }, [activeId, messages.length, busy]);

  async function send(prompt: string) {
    const trimmed = prompt.trim();
    if (!trimmed || busy) return;
    const conversationId = activeId ?? newId();
    const userMessage: Message = { role: "user", text: trimmed };
    const alreadyPending = messages.at(-1)?.role === "user" && messages.at(-1)?.text === trimmed;
    const history = alreadyPending ? messages : [...messages, userMessage];
    setActiveId(conversationId);
    if (!alreadyPending) appendMessage(conversationId, userMessage, trimmed.slice(0, 48));
    setText("");
    setFailed(false);
    setFailureMessage(null);
    setBusy(true);
    let backendFailureMessage: string | null = null;
    try {
      let reply: string;
      if (session.mode === "backend") {
        const requestId = await nexChatRequestId({
          tenantId: session.tenantId,
          userId: session.userId,
          conversationId,
          turnIndex: history.length - 1,
        });
        const result = await apiFetch<{ reply: string }>("/api/v1/nex/chat", {
          body: {
            tenantId: session.tenantId,
            requestId,
            locale,
            messages: history.slice(-12),
          },
        });
        if (!result.ok) {
          backendFailureMessage = errorMessage(result.error);
          throw new Error(result.error);
        }
        reply = result.data.reply;
      } else {
        // Anonymous/local demo remains deterministic and never calls an external model.
        reply = await askNex(history, m.nex);
      }
      appendMessage(conversationId, { role: "nex", text: reply }, trimmed.slice(0, 48));
    } catch {
      // No invented answer: show an error and give the prompt back so the user can retry.
      setFailed(true);
      setFailureMessage(backendFailureMessage);
      setText(trimmed);
    } finally {
      setBusy(false);
    }
  }

  function startNew() {
    // Back to the top of the panel: it must not keep the scroll of the conversation it replaces.
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    setActiveId(null);
    setFailed(false);
    setAssessing(false);
    setFirstWork(false);
    setShowHistory(false);
  }

  return (
    <div className="flex h-[calc(100dvh-7.5rem)] min-h-[32rem] gap-4">
      <aside
        className={clsx(
          "card w-64 shrink-0 flex-col p-4",
          showHistory
            ? "fixed inset-x-4 top-20 z-40 flex max-h-[70vh] w-auto lg:static lg:max-h-none lg:w-64"
            : "hidden lg:flex",
        )}
      >
        <button type="button" onClick={startNew} className={buttonClass("primary", "md", "w-full")}>
          <MessageSquarePlus aria-hidden className="h-4 w-4" />
          {m.nex.newChat}
        </button>
        <h2 className="mt-5 text-xs font-medium uppercase tracking-wide text-ink-muted">
          {m.nex.history}
        </h2>
        <ul className="mt-2 flex-1 space-y-1 overflow-y-auto text-sm">
          {conversations.length === 0 && (
            <li className="px-2 py-2 text-ink-muted">{m.nex.noHistory}</li>
          )}
          {conversations.map((conversation) => (
            <li key={conversation.id} className="group flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setActiveId(conversation.id);
                  setFailed(false);
                  setShowHistory(false);
                }}
                className={clsx(
                  "min-w-0 flex-1 truncate rounded-lg px-2 py-2 text-left transition",
                  conversation.id === activeId
                    ? "bg-raised-strong text-ink"
                    : "text-ink-muted hover:bg-raised hover:text-ink",
                )}
              >
                {titleOf(conversation) || m.nex.untitled}
              </button>
              <button
                type="button"
                onClick={() => remove(conversation.id)}
                aria-label={m.nex.deleteChat}
                className="rounded-lg p-1.5 text-ink-muted opacity-100 transition hover:bg-raised hover:text-danger lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
              >
                <Trash2 aria-hidden className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <section className="card flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex items-center justify-between gap-3 border-b border-line-soft px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <IconBadge icon={Bot} className="shrink-0" />
            <div className="min-w-0">
              <h1 className="truncate font-medium">{m.nav.nex}</h1>
              <p className="truncate text-xs text-ink-muted">{m.nex.subtitle}</p>
            </div>
          </div>
          <Link href="/nex/inbox" className="btn btn-secondary btn-sm shrink-0">
            <MessageSquareText aria-hidden className="h-4 w-4" />
            <span className="hidden sm:inline">Bandeja de clientes</span>
            <span className="sm:hidden">Clientes</span>
          </Link>
          <div className="flex gap-1 lg:hidden">
            <button
              type="button"
              onClick={() => setShowHistory((value) => !value)}
              aria-label={m.nex.history}
              aria-expanded={showHistory}
              className="rounded-xl p-2 text-ink-soft hover:bg-raised"
            >
              <History aria-hidden className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={startNew}
              aria-label={m.nex.newChat}
              className="rounded-xl p-2 text-ink-soft hover:bg-raised"
            >
              <MessageSquarePlus aria-hidden className="h-4 w-4" />
            </button>
          </div>
        </header>

        <div
          ref={scrollRef}
          data-nex-scroll
          className="flex-1 overflow-y-auto px-4 py-6"
          aria-live="polite"
        >
          {messages.length === 0 && firstWork ? (
            <FirstWorkFlow
              onExit={() => setFirstWork(false)}
              onDeepen={() => {
                setFirstWork(false);
                setAssessing(true);
              }}
              onSave={(plan, title) => appendMessage(newId(), { role: "nex", text: plan }, title)}
              saveFailed={syncError}
            />
          ) : messages.length === 0 && assessing ? (
            <AssessmentFlow onExit={() => setAssessing(false)} />
          ) : messages.length === 0 ? (
            <div className="mx-auto max-w-2xl">
              <h2 className="text-center text-2xl font-semibold sm:text-3xl">{m.nex.title}</h2>
              <button
                type="button"
                onClick={() => setFirstWork(true)}
                className="mt-6 flex w-full items-start gap-3 rounded-xl border border-primary/40 bg-primary/10 p-4 text-left transition hover:bg-primary/15"
              >
                <Target aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <span>
                  <span className="block font-medium">
                    Mi primera prioridad: un borrador listo para revisar
                  </span>
                  <span className="block text-sm text-ink-soft">
                    Un minuto: NEX usa los datos de su empresa, le recomienda por dónde empezar y le
                    deja un borrador para revisar. Hoy no envía nada.
                  </span>
                </span>
              </button>
              <h3 className="mt-8 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
                <Sparkles aria-hidden className="h-3.5 w-3.5" />
                {m.nex.suggestions}
              </h3>
              <div className="mt-3 flex flex-wrap gap-2">
                {m.nex.suggestionItems.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => void send(item)}
                    className={buttonClass("secondary", "md")}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <h3 className="mt-8 text-xs font-medium uppercase tracking-wide text-ink-muted">
                {m.nex.quickActions}
              </h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setAssessing(true)}
                  className="flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-left text-sm transition hover:bg-primary/15"
                >
                  <ClipboardList aria-hidden className="h-4 w-4 shrink-0 text-primary" />
                  {m.nex.assessment.start}
                </button>
                {m.nex.quickActionItems.map((item, index) => {
                  const Icon = QUICK_ACTION_ICONS[index] ?? Sparkles;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => void send(item)}
                      className="flex items-center gap-3 rounded-xl border border-line bg-surface p-3 text-left text-sm transition hover:border-primary/40 hover:bg-raised"
                    >
                      <Icon aria-hidden className="h-4 w-4 shrink-0 text-primary" />
                      {item}
                    </button>
                  );
                })}
              </div>
              <h3 className="mt-8 flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-ink-muted">
                <Lightbulb aria-hidden className="h-3.5 w-3.5" />
                {m.nex.examples}
              </h3>
              <ul className="mt-3 space-y-1">
                {m.nex.exampleItems.map((item) => (
                  <li key={item}>
                    <button
                      type="button"
                      onClick={() => void send(item)}
                      className="text-left text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline"
                    >
                      “{item}”
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-4">
              {messages.map((message, index) => (
                <motion.div
                  key={`${index}-${message.role}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={clsx(
                    "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed",
                    message.role === "user"
                      ? "ml-auto bg-primary"
                      : "border border-line bg-surface",
                  )}
                >
                  <span className="sr-only">
                    {message.role === "user" ? m.nex.you : m.nav.nex}:{" "}
                  </span>
                  {session.mode === "demo" &&
                    message.role === "nex" &&
                    !message.text.startsWith(DRAFT_MARK) && (
                      <span
                        data-simulated-notice
                        className="mb-2 flex w-fit items-center gap-2 rounded-full bg-raised px-3 py-1 text-xs text-ink-muted"
                      >
                        <Sparkles aria-hidden className="h-3.5 w-3.5 text-primary" />
                        {m.nex.simulatedReply}
                        <span className="sr-only">. </span>
                      </span>
                    )}
                  {message.text}
                </motion.div>
              ))}
              <AnimatePresence>
                {busy && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="inline-flex items-center gap-2 rounded-2xl border border-line bg-surface px-4 py-3 text-sm text-ink-muted"
                  >
                    <span className="flex gap-1" aria-hidden>
                      {[0, 1, 2].map((dot) => (
                        <motion.span
                          key={dot}
                          className="h-1.5 w-1.5 rounded-full bg-ink-muted"
                          animate={{ opacity: [0.3, 1, 0.3] }}
                          transition={{ repeat: Infinity, duration: 1, delay: dot * 0.2 }}
                        />
                      ))}
                    </span>
                    {m.nex.thinking}
                  </motion.div>
                )}
              </AnimatePresence>
              {failed && (
                <p
                  role="alert"
                  className="max-w-[85%] rounded-2xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger-soft"
                >
                  {failureMessage ?? m.nex.error}
                </p>
              )}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void send(text);
          }}
          className="border-t border-line-soft p-3"
        >
          <div className="flex items-center gap-2 rounded-2xl border border-line bg-surface p-1.5 focus-within:border-primary/50">
            <label htmlFor="nex-input" className="sr-only">
              {m.nex.placeholder}
            </label>
            <input
              id="nex-input"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={m.nex.placeholder}
              autoComplete="off"
              className="min-w-0 flex-1 bg-transparent px-3 py-2 text-sm outline-none placeholder:text-ink-muted"
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label={m.nex.send}
              className={buttonClass("primary", "md", "h-9 w-9 shrink-0 !p-0")}
            >
              <SendHorizontal aria-hidden className="h-4 w-4" />
            </button>
          </div>
          {session.mode === "demo" && (
            <p className="mt-2 text-center text-xs text-ink-muted">{m.nex.disclaimer}</p>
          )}
        </form>
      </section>
    </div>
  );
}
