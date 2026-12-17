"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { useI18n } from "@/components/i18n/I18nProvider";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { choiceClass } from "@/components/ui/choice";
import { NicheStep } from "./NicheStep";
import { PackageStep } from "./PackageStep";
import { ProfileStep } from "./ProfileStep";
import { ProgressStep, type TaskRequest } from "./ProgressStep";
import { useCreatorPlan } from "./useCreatorPlan";
import type { ExecutionTaskDto, ExecutionPayload } from "@/lib/contracts/creator-execution";
import { approveAndRequest } from "@/lib/creator-plan";
import { localToday } from "@/lib/creator";

// Approval stores a durable task; the Preview queue processes script drafts in the background when its server gates are configured.

const STEPS = [
  { key: "choose", label: "1. Elige" },
  { key: "approve", label: "2. Aprueba" },
  { key: "execution", label: "3. Ejecución" },
] as const;
type Step = (typeof STEPS)[number]["key"];

export function GuidedCreator() {
  const { m } = useI18n();
  const session = useSession();
  const { state, ready, actions } = useCreatorPlan();
  const [picked, setPicked] = useState<Step | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [task, setTask] = useState<ExecutionTaskDto | null>(null);
  const [taskRequest, setTaskRequest] = useState<TaskRequest>("idle");
  const [scriptProgress, setScriptProgress] = useState<{
    state: "idle" | "running" | "blocked" | "failed" | "completed";
    current: number;
    total: number;
    message?: string;
  }>({ state: "idle", current: 0, total: 0 });
  const requestSequence = useRef(0);
  const taskStorageKey =
    session.mode === "backend" ? `kynova-creator-task:${session.tenantId}` : null;

  const hasPackage = Boolean(state.package && state.choice);
  // Where the person left off, unless they picked another step that is open.
  const resume: Step = !hasPackage
    ? "choose"
    : state.package?.requestedAt
      ? "execution"
      : "approve";
  const step = picked && (picked === "choose" || hasPackage) ? picked : resume;

  function go(next: Step) {
    setPicked(next);
    window.scrollTo({ top: 0 });
  }

  /** Forgets what is known about the server task: the content it was about is being replaced or edited. */
  function forgetTask() {
    requestSequence.current += 1;
    setTask(null);
    setTaskRequest("idle");
    setScriptProgress({ state: "idle", current: 0, total: 0 });
    if (taskStorageKey) window.localStorage.removeItem(taskStorageKey);
  }

  function changePackage(change: Parameters<typeof actions.changePackage>[0]) {
    forgetTask();
    actions.changePackage(change);
  }

  useEffect(() => {
    if (!ready || !state.package?.requestedAt || !taskStorageKey || session.mode !== "backend")
      return;
    const tenantId = session.tenantId;
    const savedTaskId = window.localStorage.getItem(taskStorageKey);
    if (!savedTaskId) return;
    const controller = new AbortController();
    void fetch(`/api/v1/creator/executions?tenantId=${encodeURIComponent(tenantId)}`, {
      signal: controller.signal,
    })
      .then(async (response) =>
        response.ok ? (response.json() as Promise<{ tasks?: ExecutionTaskDto[] }>) : null,
      )
      .then((body) => {
        const saved = body?.tasks?.find((candidate) => candidate.id === savedTaskId);
        if (saved) setTask(saved);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [
    ready,
    session.mode,
    session.tenantId,
    state.package?.createdAt,
    state.package?.requestedAt,
    taskStorageKey,
  ]);

  const activeTaskId = task?.id;
  const activeTaskStatus = task?.status;

  useEffect(() => {
    if (
      session.mode !== "backend" ||
      !taskStorageKey ||
      !activeTaskId ||
      (activeTaskStatus !== "queued" && activeTaskStatus !== "running")
    )
      return;
    let active = true;
    const refresh = async () => {
      try {
        const response = await fetch(
          `/api/v1/creator/executions?tenantId=${encodeURIComponent(session.tenantId)}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const body = (await response.json()) as { tasks?: ExecutionTaskDto[] };
        const updated = body.tasks?.find((candidate) => candidate.id === activeTaskId);
        if (!active || !updated) return;
        setTask(updated);
        const current = Object.keys(updated.result?.scripts ?? {}).length;
        const total = state.package?.videos.length ?? 0;
        if (updated.status === "completed")
          setScriptProgress({ state: "completed", current, total });
        else if (updated.status === "blocked" || updated.status === "failed")
          setScriptProgress({
            state: updated.status,
            current,
            total,
            message: updated.statusReason ?? "execution_stopped",
          });
        else setScriptProgress({ state: "running", current, total });
      } catch {
        // The last server-confirmed task remains visible if a status poll is temporarily unavailable.
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [
    activeTaskId,
    activeTaskStatus,
    session.mode,
    session.tenantId,
    state.package?.videos.length,
    taskStorageKey,
  ]);

  async function approveAndExecute() {
    if (!state.package || !state.choice) return;
    const pack = state.package;
    const choice = state.choice;
    changePackage((current) => approveAndRequest(current, localToday()));
    // The status screen opens at once, so "sending" is visible and the button cannot be pressed again while it waits.
    go("execution");
    const sequence = requestSequence.current;
    if (session.mode === "backend") {
      const payload: ExecutionPayload = {
        channel: choice.name,
        audience: choice.audience,
        angle: choice.angle,
        pillars: choice.pillars,
        format: choice.format,
        narration: pack.voice,
        strategy: pack.strategy,
        videos: pack.videos.map(
          ({
            id,
            plannedDate,
            personalNote,
            pillar,
            idea,
            title,
            description,
            script,
            thumbnail,
            production,
          }) => ({
            id,
            plannedDate,
            personalNote,
            pillar,
            idea,
            title,
            description,
            script,
            thumbnail,
            production,
          }),
        ),
      };
      setTaskRequest("sending");
      try {
        const response = await fetch("/api/v1/creator/executions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            tenantId: session.tenantId,
            approval: "package",
            package: payload,
          }),
        });
        const body = (await response.json()) as { error?: string; task?: ExecutionTaskDto };
        // the package changed while we waited: this answer is about content that is no longer on the screen
        if (sequence !== requestSequence.current) return;
        if (response.ok && body.task) {
          setTask(body.task);
          setScriptProgress({ state: "running", current: 0, total: payload.videos.length });
          if (taskStorageKey) window.localStorage.setItem(taskStorageKey, body.task.id);
          setTaskRequest("idle");
        } else {
          setTaskRequest(
            body.error === "not_provisioned"
              ? "not_provisioned"
              : body.error === "runner_not_configured"
                ? "runner_not_configured"
                : body.error === "generation_not_ready"
                  ? "generation_not_ready"
                  : "failed",
          );
        }
      } catch {
        if (sequence === requestSequence.current) setTaskRequest("failed");
      }
    } else {
      setTaskRequest("demo");
    }
  }

  return (
    <div className="space-y-4">
      <header className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">Tu canal sin rostro con NEX</h1>
          <Badge tone="warning">Demostración</Badge>
          <span className="flex flex-1 flex-wrap justify-end gap-2">
            <Link href="/marketing" className={buttonClass("ghost", "md", "min-h-11")}>
              Volver a Marketing
            </Link>
            {confirmingReset ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    actions.reset();
                    forgetTask();
                    setPicked(null);
                    setConfirmingReset(false);
                  }}
                  className={buttonClass("primary", "md", "min-h-11")}
                >
                  Confirmar: borrar este plan
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingReset(false)}
                  className={buttonClass("secondary", "md", "min-h-11")}
                >
                  Cancelar
                </button>
              </>
            ) : (
              hasPackage && (
                <button
                  type="button"
                  onClick={() => setConfirmingReset(true)}
                  className={buttonClass("secondary", "md", "min-h-11")}
                >
                  Empezar de cero
                </button>
              )
            )}
          </span>
        </div>
        <p className="mt-1 text-ink-muted">
          Elige una propuesta y aprueba el paquete para solicitar el trabajo de NEX. Todo lo demás
          es opcional.
        </p>
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary-soft">
            Qué funciona y qué no existe todavía
          </summary>
          <ul className="list-disc space-y-1 pl-5 text-ink-soft">
            <li>
              Funciona, en este navegador: recomendación por regla fija, paquete de plantilla,
              edición, aprobaciones y guardado. En empresas conectadas, la aprobación también
              intenta registrarse en el servidor.
            </li>
            <li>
              No disponible: investigación de mercado en tiempo real, redacción con IA, voz
              sintética, video, miniaturas, edición, métricas y publicación.
            </li>
            <li>
              El registro durable está habilitado solo en el proyecto Supabase de prueba. La
              aprobación se guarda como tarea, pero no inicia investigación ni producción y no
              ejecuta trabajo 24/7.
            </li>
          </ul>
        </details>
      </header>

      {!ready ? (
        <p role="status" className="text-sm text-ink-muted">
          {m.common.loading}
        </p>
      ) : (
        <>
          <nav aria-label="Pasos">
            <ol className="grid grid-cols-3 gap-2">
              {STEPS.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    disabled={item.key !== "choose" && !hasPackage}
                    aria-current={step === item.key ? "step" : undefined}
                    onClick={() => go(item.key)}
                    className={choiceClass(
                      step === item.key,
                      "w-full font-medium disabled:cursor-not-allowed disabled:opacity-50",
                    )}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <section
            className="card p-4 sm:p-6"
            aria-label={STEPS.find((item) => item.key === step)?.label}
          >
            {step === "choose" && (
              <div className="space-y-4">
                <NicheStep
                  profile={state.profile}
                  hasPackage={hasPackage}
                  onChoose={(choice) => {
                    forgetTask();
                    actions.choose(choice);
                    go("approve");
                  }}
                />
                <ProfileStep profile={state.profile} onChange={actions.setProfile} />
              </div>
            )}
            {step === "approve" && state.package && state.choice && (
              <PackageStep
                pack={state.package}
                choice={state.choice}
                voice={state.profile.voice}
                onChange={changePackage}
                onExecution={approveAndExecute}
              />
            )}
            {step === "execution" && state.package && state.choice && (
              <ProgressStep
                pack={state.package}
                choice={state.choice}
                priority={state.profile.priority}
                task={task}
                taskRequest={taskRequest}
                scriptProgress={scriptProgress}
                onReview={() => go("approve")}
              />
            )}
          </section>
        </>
      )}
    </div>
  );
}
