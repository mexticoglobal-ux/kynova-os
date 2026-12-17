"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { CheckCircle2, RotateCcw, Send, ShieldCheck, Sparkles } from "lucide-react";
import { DIMENSION_COPY, pick, type Treatment } from "@/lib/audit-copy";
import type { ClientPack } from "@/lib/audit-packs/nova-draft";
import type { TranscriptEntry } from "@/lib/contracts/backend";
import type { Locale } from "@/lib/i18n/config";
import { entriesFromSay } from "@/lib/modules/prospects/transcript";
import {
  advance,
  greeting,
  initialState,
  promptFor,
  validate,
  type ChatState,
  type Handoff,
  type Route,
  type Say,
} from "@/lib/guided-chat";
import { BAND_COPY } from "@/lib/audit-copy";
import { Card } from "@/components/ui/Card";
import { NexBadge, ScoreCard, SummaryView } from "./AuditParts";
import { buttonClass } from "@/components/ui/Button";
import { choiceClass } from "@/components/ui/choice";

type Item = { id: number; from: "nex" | "user"; say?: Say; text?: string };

const ROUTE_LABEL: Record<Route, string> = {
  hot: "Prospecto caliente: contactar cuanto antes",
  warm: "Prospecto tibio: proponer una llamada",
  cold: "Prospecto frío: enviar información útil",
  human: "Lo atiende una persona",
};

// What the handoff card says it is. A prospect nobody can write to is "En espera" (the same words as the next action and the lead in Ventas), whatever the route: a title that proposes a call would promise what cannot be done.
const WAITING_LABEL = "En espera: sin medio de contacto";
const routeLabel = (handoff: Handoff): string =>
  !handoff.contact && handoff.route !== "human" ? WAITING_LABEL : ROUTE_LABEL[handoff.route];

const METHOD_NAME = { email: "Correo", whatsapp: "WhatsApp", phone: "Teléfono" } as const;

// Pace of NEX's messages, so the conversation reads like someone working and not like a page that appears at once.
const DELAY: Record<Say["kind"], number> = {
  text: 650,
  reaction: 800,
  working: 900,
  result: 1000,
  handoff: 800,
};

// Guided chat v1: closed choices and pre-approved copy. It stores nothing itself; whoever embeds it decides what to do with the handoff.
export function GuidedChat({
  pack,
  treatment = pack.defaultTreatment,
  paceMs = 1,
  onHandoff,
  onQuestion,
  locale = "es",
  endActions,
  persisted = false,
}: {
  pack: ClientPack;
  treatment?: Treatment;
  paceMs?: number;
  // Called once, when the conversation ends, with what the team needs. The pipeline subscribes to this.
  onHandoff?: (
    handoff: Handoff,
    context: { state: ChatState; transcript: TranscriptEntry[] },
  ) => void;
  // Optional real NEX response for an open question. Demo mode keeps the prepared handoff copy.
  onQuestion?: (question: string) => Promise<string | null>;
  locale?: Locale;
  endActions?: React.ReactNode;
  // Signed-in mode: the conversation is saved in the company, so the chat says so instead of "nothing is saved".
  persisted?: boolean;
}) {
  const [state, setState] = useState<ChatState>(() => initialState(treatment));
  const [items, setItems] = useState<Item[]>([]);
  const [queue, setQueue] = useState<Say[]>(() => greeting(pack, treatment, persisted));
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const nextId = useRef(1);
  const transcript = useRef<TranscriptEntry[]>(
    entriesFromSay(greeting(pack, treatment, persisted)),
  );
  const endRef = useRef<HTMLDivElement>(null);

  // Plays NEX's queued messages one at a time.
  useEffect(() => {
    if (queue.length === 0) return;
    const [head, ...rest] = queue;
    const timer = window.setTimeout(() => {
      setItems((current) => [...current, { id: nextId.current++, from: "nex", say: head }]);
      setQueue(rest);
    }, DELAY[head.kind] * paceMs);
    return () => window.clearTimeout(timer);
  }, [queue, paceMs]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
  }, [items, queue.length]);

  const busy = queue.length > 0 || answeringQuestion;
  const prompt = busy ? null : promptFor(state);

  function submit(label: string, value: string) {
    const result = advance(state, value, pack, persisted);
    if (result.state === state && result.say.length === 0) return;
    setItems((current) =>
      label === "" ? current : [...current, { id: nextId.current++, from: "user", text: label }],
    );
    if (label !== "")
      transcript.current.push({
        direction: "in",
        senderKind: "contact",
        contentType: prompt?.kind === "choice" ? "choice" : "text",
        body: label,
      });
    transcript.current.push(...entriesFromSay(result.say));
    setState(result.state);
    setQueue(result.say);
    const handoff = result.say.find((say) => say.kind === "handoff");
    if (handoff?.kind === "handoff")
      onHandoff?.(handoff.handoff, { state: result.state, transcript: [...transcript.current] });
    setDraft("");
    setError(null);
  }

  function submitText(event: React.FormEvent) {
    event.preventDefault();
    const problem = validate(state, draft);
    if (problem) return setError(problem);
    const value = draft.trim();
    if (state.step !== "question" || !onQuestion || !value) {
      submit(value || pick(treatment, ["Prefiero omitirlo", "Prefiero omitirlo"]), value);
      return;
    }

    const questionPrompt = prompt;
    setItems((current) => [...current, { id: nextId.current++, from: "user", text: value }]);
    transcript.current.push({
      direction: "in",
      senderKind: "contact",
      contentType: questionPrompt?.kind === "choice" ? "choice" : "text",
      body: value,
    });
    setDraft("");
    setError(null);
    setAnsweringQuestion(true);
    void (async () => {
      let answer: string | null = null;
      try {
        answer = await onQuestion(value);
      } catch {
        // An unavailable model must never block the visitor from leaving a question for the team.
      }
      const result = advance(state, value, pack, persisted);
      const say: Say[] = [
        {
          kind: "text",
          text: answer ?? questionFallback(locale),
        },
        ...result.say.slice(1),
      ];
      transcript.current.push(...entriesFromSay(say));
      setState(result.state);
      setQueue(say);
      setAnsweringQuestion(false);
    })();
  }

  function restart() {
    setState(initialState(treatment));
    setItems([]);
    transcript.current = entriesFromSay(greeting(pack, treatment, persisted));
    setQueue(greeting(pack, treatment, persisted));
    setDraft("");
    setError(null);
  }

  return (
    <div className="mx-auto max-w-2xl">
      <Card className="flex flex-col p-5 sm:p-8">
        <header className="mb-4 space-y-2">
          <NexBadge label={`NEX · ${pack.brand}`} />
          <p className="flex items-start gap-2 text-xs text-ink-muted">
            <ShieldCheck aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {onQuestion
              ? "NEX responde con IA. Si no puede hacerlo con seguridad, deriva tu pregunta al equipo."
              : "Demostración guiada: las preguntas abiertas se preparan para el equipo."}
          </p>
        </header>

        <ol className="space-y-3" aria-live="polite" aria-label="Conversación con NEX">
          {items.map((item, index) => (
            <li
              key={item.id}
              className={clsx("flex", item.from === "user" ? "justify-end" : "justify-start")}
            >
              {item.from === "user" || !item.say ? (
                <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-on-primary">
                  {item.text}
                </p>
              ) : (
                <NexMessage
                  say={item.say}
                  pack={pack}
                  treatment={treatment}
                  done={index < items.length - 1 || queue.length > 0}
                />
              )}
            </li>
          ))}
          {busy && (
            <li className="flex" role="status" aria-label="NEX está escribiendo">
              <span
                className="inline-flex gap-1 rounded-2xl rounded-bl-md bg-raised px-4 py-3"
                aria-hidden
              >
                {[0, 1, 2].map((dot) => (
                  <span
                    key={dot}
                    className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-muted"
                    style={{ animationDelay: `${dot * 150}ms` }}
                  />
                ))}
              </span>
            </li>
          )}
        </ol>

        <div className="mt-4">
          {prompt?.kind === "choice" && (
            <div className="grid gap-2" role="group" aria-label="Opciones de respuesta">
              {prompt.options.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => submit(option.label, option.id)}
                  className={choiceClass()}
                >
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {prompt?.kind === "text" && (
            <form onSubmit={submitText} noValidate className="space-y-2">
              <label htmlFor="guided-input" className="text-sm text-ink-soft">
                {prompt.label}
              </label>
              <div className="flex gap-2">
                <input
                  id="guided-input"
                  type={prompt.inputType}
                  value={draft}
                  maxLength={prompt.maxLength + 1}
                  onChange={(event) => setDraft(event.target.value)}
                  autoFocus
                  className="field min-w-0 flex-1"
                />
                <button type="submit" className={buttonClass("primary", "md")}>
                  <Send aria-hidden className="h-4 w-4" />
                  Enviar
                </button>
              </div>
              {prompt.optional && (
                <button
                  type="button"
                  onClick={() => submit("Prefiero omitirlo", "")}
                  className="text-sm text-ink-muted underline-offset-2 hover:underline"
                >
                  Omitir
                </button>
              )}
              {error && (
                <p role="alert" className="text-sm text-warning">
                  {error}
                </p>
              )}
            </form>
          )}
          {prompt?.kind === "end" && endActions}
          {prompt?.kind === "end" && (
            <button type="button" onClick={restart} className={buttonClass("secondary", "md")}>
              <RotateCcw aria-hidden className="h-4 w-4" />
              Empezar de nuevo
            </button>
          )}
        </div>
        <div ref={endRef} />
      </Card>
    </div>
  );
}

function NexMessage({
  say,
  pack,
  treatment,
  done,
}: {
  say: Say;
  pack: ClientPack;
  treatment: Treatment;
  done: boolean;
}) {
  switch (say.kind) {
    case "text":
      return (
        <p className="max-w-[85%] rounded-2xl rounded-bl-md bg-raised px-4 py-2.5 text-sm text-ink">
          {say.text}
        </p>
      );
    case "reaction":
      return (
        <p
          className="flex max-w-[85%] items-start gap-2 rounded-2xl rounded-bl-md border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm text-ink"
          data-testid="reaction"
        >
          <Sparkles aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-primary-soft" />
          {say.text}
        </p>
      );
    case "working":
      return (
        <p
          className={clsx(
            "flex items-center gap-2 px-1 text-sm",
            done ? "text-ink-muted" : "text-ink",
          )}
          data-testid="working"
        >
          {done ? (
            <CheckCircle2 aria-hidden className="h-4 w-4 text-primary-soft" />
          ) : (
            <span aria-hidden className="h-3 w-3 animate-pulse rounded-full bg-primary/70" />
          )}
          {say.text}
        </p>
      );
    case "result":
      return (
        <div
          className="w-full space-y-6 rounded-2xl border border-line bg-surface p-4 sm:p-5"
          data-testid="result"
        >
          <ScoreCard
            result={{
              version: 1,
              basis: "selfReported",
              score: say.score,
              band: say.band,
              infrastructure: say.infrastructure,
              gaps: [],
              strengths: [],
            }}
            status={say.status}
          />
          <SummaryView summary={say.summary} pack={pack} treatment={treatment} />
          <p className="text-xs text-ink-muted">
            Diagnóstico basado únicamente en lo que usted declaró; no se verificó ningún dato real
            del negocio.
          </p>
        </div>
      );
    case "handoff":
      return <HandoffCard handoff={say.handoff} pack={pack} />;
  }
}

function questionFallback(locale: Locale): string {
  const copy: Record<Locale, string> = {
    es: "No pude preparar una respuesta ahora. Dejo tu pregunta para que el equipo pueda ayudarte.",
    en: "I couldn't prepare an answer right now. I'll leave your question for the team to help you.",
    fr: "Je ne peux pas préparer de réponse pour le moment. Je transmets votre question à l’équipe.",
    de: "Ich kann gerade keine Antwort vorbereiten. Ich leite deine Frage an das Team weiter.",
    it: "Non riesco a preparare una risposta in questo momento. Lascio la tua domanda al team.",
    pt: "Não consegui preparar uma resposta agora. Vou deixar sua pergunta para a equipe ajudar.",
    ja: "ただいま回答を準備できません。チームが対応できるよう、ご質問を引き継ぎます。",
    zh: "我现在无法准备答复，会把你的问题转给团队跟进。",
  };
  return copy[locale];
}

function HandoffCard({ handoff, pack }: { handoff: Handoff; pack: ClientPack }) {
  const rows: [string, string][] = [
    ["Qué hacer", handoff.nextStep],
    ["Por qué", handoff.reasons.join(" ")],
  ];
  if (handoff.contact)
    rows.push([
      "Contacto",
      `${handoff.contact.name ?? ""} · ${METHOD_NAME[handoff.contact.method]}: ${handoff.contact.value}`,
    ]);
  if (handoff.business.name) rows.push(["Negocio", handoff.business.name]);
  if (handoff.business.challenge) rows.push(["Prioridad", handoff.business.challenge]);
  if (handoff.question) rows.push(["Pregunta", handoff.question]);
  if (handoff.audit) {
    rows.push([
      "Business Score",
      `${handoff.audit.score} / 100 · ${BAND_COPY[handoff.audit.band].label}`,
    ]);
    rows.push([
      "Principales brechas",
      handoff.audit.topGaps.map((gap) => DIMENSION_COPY[gap].label).join(", ") ||
        "Ninguna importante",
    ]);
  }
  if (handoff.services.length > 0)
    rows.push([
      "Servicios sugeridos",
      handoff.services.map((id) => pack.services[id]?.name ?? id).join(", "),
    ]);
  if (handoff.qualification) rows.push(["Calificación", `${handoff.qualification.points} puntos`]);

  return (
    <section
      className="w-full rounded-2xl border border-primary/30 bg-primary/10 p-4"
      data-testid="handoff"
      aria-label="Traspaso para el equipo"
    >
      <p className="text-xs uppercase tracking-wide text-primary-soft">{`Traspaso para ${pack.brand}`}</p>
      <h3 className="mt-1 font-medium">{routeLabel(handoff)}</h3>
      <dl className="mt-3 grid gap-2 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-0.5 sm:grid-cols-[9rem_1fr] sm:gap-3">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
