"use client";

import { useId, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { AREA, FIELD, LABEL } from "@/components/ui/form";
import { PLAN_LIMITS, VIDEO_PARTS, type ChannelPackage, type PlanVideo } from "@/lib/contracts/creator-plan";
import { approvalProgress, approveAll, approveVideo, editPart, isVideoApproved, setApproval, setOwnInput, setPlannedDate, setStrategy } from "@/lib/creator-plan";
import { BAR, PART_LABEL } from "./labels";

type Props = { pack: ChannelPackage; onChange: (change: (pack: ChannelPackage) => ChannelPackage) => void; onProgress: () => void };

const ROWS = { idea: 3, title: 2, description: 5, script: 12, thumbnail: 3, production: 5 } as const;

function ApproveButton({ approved, label, onToggle }: { approved: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={approved} aria-label={`${approved ? "Quitar aprobación" : "Aprobar"}: ${label}`} onClick={onToggle} className={buttonClass(approved ? "accent" : "secondary", "md", "min-h-11")}>
      {approved ? "✓ Aprobado" : "Aprobar"}
    </button>
  );
}

function VideoCard({ video, number, open, onChange }: { video: PlanVideo; number: number; open: boolean; onChange: Props["onChange"] }) {
  const ids = useId();
  return (
    <details className="rounded-2xl border border-line bg-surface p-4" open={open}>
      <summary className="min-h-11 cursor-pointer">
        <span className="font-semibold">
          {number}. {video.title}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          {video.plannedDate} · {video.pillar}
          <Badge tone={isVideoApproved(video) ? "success" : "neutral"}>
            {video.approved.length}/{VIDEO_PARTS.length} aprobados
          </Badge>
          {video.ownInput.trim() === "" && <Badge tone="warning">Falta tu aporte propio</Badge>}
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        {!isVideoApproved(video) && (
          <button type="button" onClick={() => onChange((pack) => approveVideo(pack, video.id))} className={buttonClass("primary", "md", "min-h-11")}>
            Aprobar este video completo
          </button>
        )}
        {VIDEO_PARTS.map((part) => (
          <div key={part}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`${ids}-${part}`} className="text-sm font-medium text-ink-soft">
                {PART_LABEL[part]}
              </label>
              <ApproveButton
                approved={video.approved.includes(part)}
                label={`${PART_LABEL[part]} del video ${number}`}
                onToggle={() => onChange((pack) => setApproval(pack, video.id, part, !video.approved.includes(part)))}
              />
            </div>
            <textarea id={`${ids}-${part}`} rows={ROWS[part]} maxLength={PLAN_LIMITS.text} className={`${AREA} w-full`} value={video[part]} onChange={(event) => onChange((pack) => editPart(pack, video.id, part, event.target.value))} />
          </div>
        ))}
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-3">
          <label htmlFor={`${ids}-own`} className={LABEL}>
            Tu aporte propio (experiencia, datos u opinión)
          </label>
          <textarea id={`${ids}-own`} rows={3} maxLength={PLAN_LIMITS.text} className={`${AREA} w-full`} value={video.ownInput} onChange={(event) => onChange((pack) => setOwnInput(pack, video.id, event.target.value))} />
          <p className="mt-2 text-xs text-ink-muted">Sin esto el video no puede marcarse como listo. YouTube indica que no monetiza contenido de plantilla sin aporte original.</p>
        </div>
      </div>
    </details>
  );
}

export function PackageStep({ pack, onChange, onProgress }: Props) {
  const ids = useId();
  const [confirming, setConfirming] = useState(false);
  const { done, total } = approvalProgress(pack);

  return (
    <div className="space-y-5">
      <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
        Borrador de plantilla, no escrito por un modelo de IA ni investigado: usa tus respuestas y deja entre corchetes lo que debe ser real. Todo se puede editar; editar algo aprobado le quita la aprobación.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
        <div className="min-w-48 flex-1">
          <p className="text-sm font-medium">
            Aprobado: {done} de {total} elementos
          </p>
          <progress className={BAR} value={done} max={total} aria-label="Elementos aprobados" />
        </div>
        <div className="flex flex-wrap gap-2">
          {done < total &&
            (confirming ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onChange(approveAll);
                    setConfirming(false);
                  }}
                  className={buttonClass("primary", "md", "min-h-11")}
                >
                  Sí, aprobar estrategia, calendario y {pack.videos.length} videos
                </button>
                <button type="button" onClick={() => setConfirming(false)} className={buttonClass("secondary", "md", "min-h-11")}>
                  Cancelar
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setConfirming(true)} className={buttonClass("primary", "md", "min-h-11")}>
                Aprobar todo
              </button>
            ))}
          <button type="button" onClick={onProgress} className={buttonClass("secondary", "md", "min-h-11")}>
            Ver progreso
          </button>
        </div>
        {confirming && <p className="w-full text-sm text-ink-muted">Aprobar no publica, no programa ni gasta nada. Solo marca el borrador como revisado por ti.</p>}
      </div>

      <section aria-labelledby={`${ids}-strategy`} className="rounded-2xl border border-line bg-surface p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${ids}-strategy`} className="font-semibold">
            Estrategia del canal
          </h3>
          <ApproveButton approved={pack.strategyApproved} label="estrategia" onToggle={() => onChange((current) => ({ ...current, strategyApproved: !current.strategyApproved }))} />
        </div>
        <textarea aria-labelledby={`${ids}-strategy`} rows={8} maxLength={PLAN_LIMITS.text} className={`${AREA} w-full`} value={pack.strategy} onChange={(event) => onChange((current) => setStrategy(current, event.target.value))} />
      </section>

      <section aria-labelledby={`${ids}-calendar`} className="rounded-2xl border border-line bg-surface p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 id={`${ids}-calendar`} className="font-semibold">
            Calendario de 4 semanas
          </h3>
          <ApproveButton approved={pack.calendarApproved} label="calendario" onToggle={() => onChange((current) => ({ ...current, calendarApproved: !current.calendarApproved }))} />
        </div>
        <ul className="grid gap-2 md:grid-cols-2">
          {pack.videos.map((video) => (
            <li key={video.id} className="flex flex-wrap items-center gap-3">
              <input type="date" aria-label={`Fecha: ${video.title}`} className={FIELD} value={video.plannedDate} onChange={(event) => onChange((current) => setPlannedDate(current, video.id, event.target.value))} />
              <span className="min-w-0 flex-1 text-sm">{video.title}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-muted">Las fechas son de planificación: no programan ninguna publicación.</p>
      </section>

      <div className="space-y-3">
        <h3 className="font-semibold">Videos del paquete ({pack.videos.length})</h3>
        {pack.videos.map((video, position) => (
          <VideoCard key={video.id} video={video} number={position + 1} open={position === 0} onChange={onChange} />
        ))}
      </div>
    </div>
  );
}
