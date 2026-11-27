"use client";

import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { NEX_JOBS, type ChannelPackage, type NicheChoice, type Priority } from "@/lib/contracts/creator-plan";
import { MONETIZATION_CRITERIA as criteria, approvalProgress, isVideoApproved } from "@/lib/creator-plan";
import { NICHES } from "@/lib/creator-plan-demo";
import { JOB_LABEL, PATH_LABEL, PATH_NOTE } from "./labels";

type Props = { pack: ChannelPackage; choice: NicheChoice; priority: Priority | null; onReview: () => void };

const number = (value: number) => value.toLocaleString("es-ES");

export function ProgressStep({ pack, choice, priority, onReview }: Props) {
  const { done, total } = approvalProgress(pack);
  const requested = pack.requestedAt !== null && done === total;
  const paths = NICHES.find((niche) => niche.id === choice.nicheId)?.paths ?? [];

  return (
    <div className="space-y-4">
      <div role="status" className="rounded-2xl border border-warning/50 bg-warning/10 p-5">
        <h2 className="text-xl font-bold">{requested ? "Paquete aprobado. La producción todavía no está disponible." : "Falta aprobar el paquete"}</h2>
        <p className="mt-1 text-sm text-ink-soft">
          {requested
            ? `Tu pedido de ejecución quedó anotado el ${pack.requestedAt} solo en este navegador. No se está ejecutando nada: aún no hay un servicio que lo reciba.`
            : `Aprobado: ${done} de ${total}. Si cambiaste algo, vuelve a aprobar desde el paquete.`}
        </p>
        <button type="button" onClick={onReview} className={buttonClass("secondary", "md", "mt-3 min-h-11")}>
          {requested ? "Ver o editar el paquete" : "Ir a aprobar"}
        </button>
      </div>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Trabajo de NEX">
        <h3 className="font-semibold">Trabajo de NEX (ninguna tarea es tuya)</h3>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {NEX_JOBS.map((job) => (
            <li key={job} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-shade p-3 text-sm">
              {JOB_LABEL[job]}
              <Badge tone="warning">No disponible</Badge>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Videos">
        <h3 className="font-semibold">Videos: 0 de {pack.videos.length} producidos</h3>
        <ul className="mt-3 space-y-2">
          {pack.videos.map((video) => (
            <li key={video.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-shade p-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="font-medium">{video.title}</span>
                <span className="block text-ink-muted">Fecha planificada: {video.plannedDate}</span>
              </span>
              <Badge tone={isVideoApproved(video) ? "success" : "neutral"}>{isVideoApproved(video) ? "Aprobado" : "Sin aprobar"}</Badge>
              <Badge tone="warning">Sin producir</Badge>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Métricas">
        <h3 className="flex flex-wrap items-center gap-2 font-semibold">
          Métricas de audiencia <Badge tone="warning">No disponibles</Badge>
        </h3>
        <p className="mt-2 text-sm text-ink-muted">No hay ningún canal conectado. No se muestran cifras de ejemplo.</p>
      </section>

      <details className="rounded-2xl border border-line bg-surface p-4" open={priority === "monetize"}>
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Monetización (opcional)</summary>
        <p className="mt-2 text-sm text-ink-muted">No es obligatoria y no hace falta vender nada. Vías generales que podrían considerarse, sin análisis ni promesa de ingresos:</p>
        {paths.length === 0 ? (
          <p className="mt-2 text-sm">Sin sugerencias para un nicho propio: no se ha investigado.</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm">
            {paths.map((path) => (
              <li key={path}>
                <span className="font-medium">{PATH_LABEL[path]}.</span> <span className="text-ink-muted">{PATH_NOTE[path]}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm text-ink-muted">
          Para solicitar el Programa de Partners: {number(criteria.subscribers)} suscriptores y además {number(criteria.watchHours)} horas válidas en {criteria.watchWindowMonths} meses o {number(criteria.shortsViews)} vistas válidas de Shorts en{" "}
          {criteria.shortsWindowDays} días. Cumplirlo no garantiza la aceptación. Leído el {criteria.checkedAt} en la{" "}
          <a className="text-primary-soft underline" href={criteria.source} target="_blank" rel="noreferrer">
            ayuda oficial de YouTube
          </a>
          , que anuncia cambios desde el {criteria.changesFrom}.
        </p>
      </details>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Acciones que requieren tu aprobación">
        <h3 className="font-semibold">Pedirán tu aprobación cuando existan</h3>
        <div className="mt-3 flex flex-wrap gap-2">
          {["Conectar YouTube", "Publicar o programar", "Gastar dinero", "Activar un servicio de pago"].map((action) => (
            <button key={action} type="button" disabled className={buttonClass("secondary", "md", "min-h-11")}>
              {action} (no disponible)
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
