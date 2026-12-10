"use client";

import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import {
  NEX_JOBS,
  type ChannelPackage,
  type NicheChoice,
  type Priority,
} from "@/lib/contracts/creator-plan";
import {
  MONETIZATION_CRITERIA as criteria,
  approvalProgress,
  isVideoApproved,
} from "@/lib/creator-plan";
import { NICHES } from "@/lib/creator-plan-demo";
import type { ExecutionTaskDto } from "@/lib/contracts/creator-execution";
import { JOB_LABEL, PATH_LABEL, PATH_NOTE, TASK_STATUS } from "./labels";

/** What happened with the request to the server: "demo" has no session or database to ask. */
export type TaskRequest =
  | "idle"
  | "sending"
  | "demo"
  | "not_provisioned"
  | "runner_not_configured"
  | "generation_not_ready"
  | "failed";
export type ScriptProgress = {
  state: "idle" | "running" | "blocked" | "failed" | "completed";
  current: number;
  total: number;
  message?: string;
};

const NOT_CREATED: Record<TaskRequest, string> = {
  idle: "No hay una tarea confirmada por el servidor para este paquete.",
  sending: "Enviando la aprobación al servidor…",
  demo: "Modo demostración: no hay sesión ni base de datos, así que no se envió nada.",
  not_provisioned:
    "La base de tareas no está habilitada (migración sin aplicar). No se creó ninguna tarea.",
  runner_not_configured:
    "El ejecutor de fondo no está conectado en este entorno. No se creó ninguna tarea.",
  generation_not_ready:
    "La aprobación quedó guardada en este navegador, pero NEX todavía no tiene el prompt evaluado y la activación del Worker para esta empresa. No se creó ninguna tarea ni se consumió IA.",
  failed:
    "El servidor no confirmó la tarea. Puedes volver a solicitarla: el mismo contenido no se duplica.",
};

type Props = {
  pack: ChannelPackage;
  choice: NicheChoice;
  priority: Priority | null;
  task: ExecutionTaskDto | null;
  taskRequest: TaskRequest;
  scriptProgress: ScriptProgress;
  onReview: () => void;
};

const number = (value: number) => value.toLocaleString("es-ES");

export function ProgressStep({
  pack,
  choice,
  priority,
  task,
  taskRequest,
  scriptProgress,
  onReview,
}: Props) {
  const { done, total } = approvalProgress(pack);
  const requested = pack.requestedAt !== null && done === total;
  const paths = NICHES.find((niche) => niche.id === choice.nicheId)?.paths ?? [];

  return (
    <div className="space-y-4">
      <div className="grid gap-3 lg:grid-cols-2">
        <section
          className="rounded-2xl border border-line bg-surface p-5"
          aria-label="Aprobación del paquete"
        >
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">
            Aprobación del paquete{" "}
            <Badge tone={requested ? "primary" : "neutral"}>
              {requested ? "Aprobado" : "Pendiente"}
            </Badge>
          </h2>
          <p className="mt-2 text-sm text-ink-soft">
            {requested
              ? task
                ? `El paquete se aprobó el ${pack.requestedAt} y la tarea está registrada en el servidor.`
                : `El paquete se aprobó el ${pack.requestedAt}.`
              : `Aprobado: ${done} de ${total}. Si cambiaste algo, vuelve a aprobar desde el paquete.`}
          </p>
          {!task && requested && taskRequest === "demo" && (
            <p className="mt-2 text-sm text-ink-muted">
              Esta aprobación solo está guardada en este navegador; no se envió a NEX.
            </p>
          )}
          <button
            type="button"
            onClick={onReview}
            className={buttonClass("secondary", "md", "mt-3 min-h-11")}
          >
            {requested ? "Ver o editar el paquete" : "Ir a aprobar"}
          </button>
        </section>

        <section
          role="status"
          className="rounded-2xl border border-warning/50 bg-warning/10 p-5"
          aria-label="Tarea en el servidor"
        >
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">
            Tarea en el servidor{" "}
            <Badge tone={task ? TASK_STATUS[task.status].tone : "neutral"}>
              {task
                ? TASK_STATUS[task.status].label
                : taskRequest === "sending"
                  ? "Enviando"
                  : "No creada"}
            </Badge>
          </h2>
          {task ? (
            <>
              <p className="mt-2 text-sm text-ink-soft">
                {task.statusReason === "no_worker"
                  ? "Esta es una tarea anterior al piloto de guiones y no se procesa automáticamente."
                  : TASK_STATUS[task.status].meaning}
              </p>
              <p className="mt-2 break-all text-xs text-ink-muted">Tarea {task.id}</p>
            </>
          ) : (
            <p className="mt-2 text-sm text-ink-soft">{NOT_CREATED[taskRequest]}</p>
          )}
        </section>
      </div>

      <section
        className="rounded-2xl border border-line bg-surface p-4"
        aria-label="Trabajo de NEX"
      >
        <h3 className="font-semibold">Trabajo que NEX todavía no puede ejecutar</h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {NEX_JOBS.map((job) => (
            <li
              key={job}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-shade p-3 text-sm"
            >
              {JOB_LABEL[job]}
              <Badge tone="warning">Aún no disponible</Badge>
            </li>
          ))}
        </ul>
      </section>

      <section
        className="rounded-2xl border border-line bg-surface p-4"
        aria-label="Guiones de NEX"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">
              Guiones de NEX: {Object.keys(task?.result?.scripts ?? {}).length} de{" "}
              {pack.videos.length}
            </h3>
            <p className="mt-1 text-sm text-ink-muted">
              {task
                ? "NEX prepara los guiones en segundo plano. No se publica nada."
                : "Todavía no se envió una tarea a NEX; los textos de este paquete son plantillas."}
            </p>
          </div>
          <Badge tone={task?.status === "completed" ? "success" : "warning"}>
            {task?.status === "completed"
              ? "Guiones listos"
              : task?.status === "blocked"
                ? "NEX necesita configuración"
                : task?.status === "failed"
                  ? "Ejecución detenida"
                  : task?.status === "running"
                    ? `NEX preparando ${scriptProgress.current} de ${scriptProgress.total}`
                    : task?.status === "queued"
                      ? "En cola de NEX"
                      : "No iniciado"}
          </Badge>
        </div>
        {scriptProgress.state === "blocked" && scriptProgress.message && (
          <p
            role="status"
            className="mt-3 rounded-xl border border-warning/50 bg-warning/10 p-3 text-sm"
          >
            NEX todavía no puede generar: {scriptProgress.message}
          </p>
        )}
        {scriptProgress.state === "failed" && scriptProgress.message && (
          <p
            role="status"
            className="mt-3 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm"
          >
            No se completó esta ejecución: {scriptProgress.message}
          </p>
        )}
        {scriptProgress.state === "completed" && (
          <p role="status" className="mt-3 text-sm text-success">
            Los guiones que se generaron están guardados en la tarea de tu empresa.
          </p>
        )}
        <ul className="mt-3 space-y-2">
          {pack.videos.map((video) => (
            <li
              key={video.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-shade p-3 text-sm"
            >
              <span className="min-w-0 flex-1">
                <span className="font-medium">{video.title}</span>
                <span className="block text-ink-muted">Fecha planificada: {video.plannedDate}</span>
              </span>
              <Badge tone={isVideoApproved(video) ? "success" : "neutral"}>
                {isVideoApproved(video) ? "Aprobado" : "Sin aprobar"}
              </Badge>
              <Badge
                tone={task?.result?.scripts[video.id] ? "success" : task ? "warning" : "neutral"}
              >
                {task?.result?.scripts[video.id]
                  ? "Guion de NEX listo"
                  : task?.status === "blocked"
                    ? "Guion bloqueado"
                    : task?.status === "queued" || task?.status === "running"
                      ? "Guion en proceso"
                      : task?.status === "failed"
                        ? "No generado"
                        : "Sin tarea de NEX"}
              </Badge>
              {task?.result?.scripts[video.id] && (
                <details className="w-full rounded-lg border border-line p-3">
                  <summary className="min-h-10 cursor-pointer py-2 font-medium">
                    Revisar borrador de NEX
                  </summary>
                  <div className="space-y-3 pt-2">
                    <div>
                      <h4 className="font-semibold">Gancho</h4>
                      <p className="whitespace-pre-wrap text-ink-soft">
                        {task.result.scripts[video.id].hook}
                      </p>
                    </div>
                    <div>
                      <h4 className="font-semibold">Desarrollo</h4>
                      <p className="whitespace-pre-wrap text-ink-soft">
                        {task.result.scripts[video.id].development}
                      </p>
                    </div>
                    <div>
                      <h4 className="font-semibold">Cierre</h4>
                      <p className="whitespace-pre-wrap text-ink-soft">
                        {task.result.scripts[video.id].closing}
                      </p>
                    </div>
                    <p className="text-xs text-ink-muted">
                      Borrador sin investigación. Verifica los datos antes de producir o publicar.
                    </p>
                  </div>
                </details>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Métricas">
        <h3 className="flex flex-wrap items-center gap-2 font-semibold">
          Métricas de audiencia <Badge tone="warning">No disponibles</Badge>
        </h3>
        <p className="mt-2 text-sm text-ink-muted">
          No hay ningún canal conectado. No se muestran cifras de ejemplo.
        </p>
      </section>

      <details
        className="rounded-2xl border border-line bg-surface p-4"
        open={priority === "monetize"}
      >
        <summary className="min-h-11 cursor-pointer py-2 font-medium">
          Monetización (opcional)
        </summary>
        <p className="mt-2 text-sm text-ink-muted">
          No es obligatoria y no hace falta vender nada. Vías generales que podrían considerarse,
          sin análisis ni promesa de ingresos:
        </p>
        {paths.length === 0 ? (
          <p className="mt-2 text-sm">
            Sin sugerencias para un nicho propio: no se ha investigado.
          </p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {paths.map((path) => (
              <li key={path}>
                <span className="font-medium">{PATH_LABEL[path]}.</span>{" "}
                <span className="text-ink-muted">{PATH_NOTE[path]}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-ink-muted">
          Para solicitar el Programa de Partners: {number(criteria.subscribers)} suscriptores y
          además {number(criteria.watchHours)} horas válidas en {criteria.watchWindowMonths} meses o{" "}
          {number(criteria.shortsViews)} vistas válidas de Shorts en {criteria.shortsWindowDays}{" "}
          días. Cumplirlo no garantiza la aceptación. Leído el {criteria.checkedAt} en la{" "}
          <a
            className="text-primary-soft underline"
            href={criteria.source}
            target="_blank"
            rel="noreferrer"
          >
            ayuda oficial de YouTube
          </a>
          , que anuncia cambios desde el {criteria.changesFrom}.
        </p>
      </details>

      <section
        className="rounded-2xl border border-line bg-surface p-4"
        aria-label="Acciones que requieren tu aprobación"
      >
        <h3 className="font-semibold">Pedirán tu aprobación cuando existan</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            "Conectar YouTube",
            "Publicar o programar",
            "Gastar dinero",
            "Activar un servicio de pago",
          ].map((action) => (
            <button
              key={action}
              type="button"
              disabled
              className={buttonClass("secondary", "md", "min-h-11")}
            >
              {action} (no disponible)
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
