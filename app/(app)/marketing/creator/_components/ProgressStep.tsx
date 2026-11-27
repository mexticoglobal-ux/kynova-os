"use client";

import { useState } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { PRODUCTION_STAGES } from "@/lib/contracts/creator";
import type { ChannelPackage, NicheChoice } from "@/lib/contracts/creator-plan";
import { localToday, nextStage } from "@/lib/creator";
import { MONETIZATION_CRITERIA as criteria, SAMPLE_METRICS, advanceStage, applyAdjustment, approvalProgress, isVideoApproved, share } from "@/lib/creator-plan";
import { BAR } from "./labels";

type Props = { pack: ChannelPackage; choice: NicheChoice; onChange: (change: (pack: ChannelPackage) => ChannelPackage) => void; onReview: () => void };

const number = (value: number) => value.toLocaleString("es-ES");

function Meter({ label, value, target }: { label: string; value: number | null; target: number }) {
  return (
    <div className="rounded-xl border border-line bg-shade p-3">
      <p className="text-sm font-medium">{label}</p>
      <p className="mt-1 text-sm text-ink-soft">{value === null ? `Sin datos · meta ${number(target)}` : `${number(value)} de ${number(target)} (${share(value, target)} %) · ejemplo`}</p>
      <progress className={BAR} value={value === null ? 0 : share(value, target)} max={100} aria-label={label} />
    </div>
  );
}

export function ProgressStep({ pack, choice, onChange, onReview }: Props) {
  const { m } = useI18n();
  const stages = m.creatorStudio.production.stages;
  const [sample, setSample] = useState(false);
  const approval = approvalProgress(pack);
  const finalStage = PRODUCTION_STAGES.length - 1;
  const advanced = pack.videos.reduce((sum, video) => sum + PRODUCTION_STAGES.indexOf(video.stage), 0);
  const bestPillar = choice.pillars[SAMPLE_METRICS.bestPillarIndex];
  // The rule returns the same package when there is nothing to move: say so instead of offering a button that does nothing.
  const canAdjust = applyAdjustment(pack, bestPillar, localToday()) !== pack;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm font-medium">
            Revisión: {approval.done} de {approval.total} elementos aprobados
          </p>
          <progress className={BAR} value={approval.done} max={approval.total} aria-label="Elementos aprobados" />
          <button type="button" onClick={onReview} className={buttonClass("secondary", "md", "mt-3 min-h-11")}>
            Revisar paquete
          </button>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <p className="text-sm font-medium">
            Producción: {pack.videos.filter((video) => video.stage === "ready").length} de {pack.videos.length} videos listos
          </p>
          <progress className={BAR} value={advanced} max={pack.videos.length * finalStage} aria-label="Avance de producción" />
          <p className="mt-3 text-xs text-ink-muted">Avanzar una etapa es una marca tuya: aquí no se graba ni se edita ningún video.</p>
        </div>
      </div>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Producción por video">
        <h3 className="font-semibold">Producción por video</h3>
        <ul className="mt-3 space-y-3">
          {pack.videos.map((video) => {
            const next = nextStage(video.stage);
            const blocked = !isVideoApproved(video) ? "Apruébalo antes de producir" : next === "ready" && video.ownInput.trim() === "" ? "Añade tu aporte propio" : null;
            return (
              <li key={video.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-shade p-3">
                <span className="min-w-0 flex-1 text-sm">
                  <span className="font-medium">{video.title}</span>
                  <span className="block text-ink-muted">{video.plannedDate}</span>
                </span>
                <Badge tone={video.stage === "ready" ? "success" : "primary"}>{stages[video.stage]}</Badge>
                {next && blocked && <span className="text-sm text-warning">{blocked}</span>}
                {next && (
                  <button type="button" disabled={Boolean(blocked)} aria-label={`Avanzar etapa: ${video.title}`} onClick={() => onChange((current) => advanceStage(current, video.id))} className={buttonClass("secondary", "md", "min-h-11")}>
                    Pasar a {stages[next]}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Audiencia y monetización">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex flex-wrap items-center gap-2 font-semibold">
            Audiencia y criterios de monetización
            <Badge tone="warning">{sample ? "Métricas ficticias" : "YouTube no conectado"}</Badge>
          </h3>
          <button type="button" aria-pressed={sample} onClick={() => setSample(!sample)} className={buttonClass("secondary", "md", "min-h-11")}>
            {sample ? "Ocultar ejemplo" : "Ver ejemplo con métricas ficticias"}
          </button>
        </div>
        <div className="mt-3 grid gap-3 lg:grid-cols-3">
          <Meter label="Suscriptores" value={sample ? SAMPLE_METRICS.subscribers : null} target={criteria.subscribers} />
          <Meter label={`Horas de visualización válidas (${criteria.watchWindowMonths} meses)`} value={sample ? SAMPLE_METRICS.watchHours : null} target={criteria.watchHours} />
          <Meter label={`O vistas válidas de Shorts (${criteria.shortsWindowDays} días)`} value={sample ? SAMPLE_METRICS.shortsViews : null} target={criteria.shortsViews} />
        </div>
        <p className="mt-3 text-sm text-ink-muted">
          Criterio para solicitar el Programa de Partners: suscriptores y además una de las otras dos metas. Cumplirlo no garantiza la aceptación: hay revisión del canal, políticas y otros requisitos. Leído el {criteria.checkedAt} en la{" "}
          <a className="text-primary-soft underline" href={criteria.source} target="_blank" rel="noreferrer">
            ayuda oficial de YouTube
          </a>
          , que anuncia cambios desde el {criteria.changesFrom}.
        </p>
        {sample && (
          <div className="mt-4 rounded-xl border border-accent/50 bg-accent/10 p-3">
            <p className="text-sm font-medium">Ajuste de ejemplo (regla fija, NEX no está aprendiendo)</p>
            <p className="mt-1 text-sm text-ink-soft">
              Dato ficticio: «{bestPillar}» retiene más y la visualización media es {SAMPLE_METRICS.averageViewPercent} %. Propuesta: adelantar los videos de ese pilar que siguen en guion.
            </p>
            <button type="button" disabled={!canAdjust} onClick={() => onChange((current) => applyAdjustment(current, bestPillar, localToday()))} className={buttonClass("primary", "md", "mt-3 min-h-11")}>
              Aprobar y reordenar calendario
            </button>
            {!canAdjust && <p role="status" className="mt-2 text-sm text-ink-muted">Los videos pendientes ya están en ese orden: no hay nada que mover.</p>}
          </div>
        )}
        {pack.adjustments.length > 0 && (
          <ul className="mt-3 list-disc pl-5 text-sm text-ink-soft">
            {pack.adjustments.map((text, position) => (
              <li key={`${position}-${text}`}>{text}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-surface p-4" aria-label="Acciones que requieren tu aprobación">
        <h3 className="font-semibold">Acciones que siempre pedirán tu aprobación</h3>
        <p className="mt-1 text-sm text-ink-muted">Ninguna está disponible en esta demostración.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {["Conectar YouTube", "Publicar o programar", "Gastar dinero", "Activar un servicio de pago"].map((action) => (
            <button key={action} type="button" disabled className={buttonClass("secondary", "md", "min-h-11")}>
              {action}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
