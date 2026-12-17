"use client";

import { useId } from "react";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { AREA, FIELD, LABEL } from "@/components/ui/form";
import {
  PLAN_LIMITS,
  VIDEO_PARTS,
  type ChannelPackage,
  type NicheChoice,
  type PlanVideo,
  type Voice,
} from "@/lib/contracts/creator-plan";
import { localToday } from "@/lib/creator";
import {
  approvalProgress,
  approveAndRequest,
  editPart,
  isVideoApproved,
  setApproval,
  setPersonalNote,
  setPlannedDate,
  setStrategy,
} from "@/lib/creator-plan";
import { NICHES } from "@/lib/creator-plan-demo";
import { NARRATION_STATUS, PART_LABEL, VOICE_LABEL } from "./labels";

type Props = {
  pack: ChannelPackage;
  choice: NicheChoice;
  voice: Voice;
  onChange: (change: (pack: ChannelPackage) => ChannelPackage) => void;
  onExecution: () => void;
};

const ROWS = {
  idea: 3,
  title: 2,
  description: 5,
  script: 12,
  thumbnail: 3,
  production: 6,
} as const;

function ApproveButton({
  approved,
  label,
  onToggle,
}: {
  approved: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={approved}
      aria-label={`${approved ? "Quitar aprobación" : "Aprobar"}: ${label}`}
      onClick={onToggle}
      className={buttonClass(approved ? "accent" : "secondary", "md", "min-h-11")}
    >
      {approved ? "✓ Aprobado" : "Aprobar"}
    </button>
  );
}

function VideoCard({
  video,
  number,
  onChange,
}: {
  video: PlanVideo;
  number: number;
  onChange: Props["onChange"];
}) {
  const ids = useId();
  return (
    <details className="rounded-xl border border-line bg-shade p-3">
      <summary className="min-h-11 cursor-pointer">
        <span className="font-medium">
          {number}. {video.title}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
          {video.plannedDate} · {video.pillar}
          <Badge tone={isVideoApproved(video) ? "success" : "neutral"}>
            {video.approved.length}/{VIDEO_PARTS.length} aprobados
          </Badge>
        </span>
      </summary>
      <div className="mt-4 space-y-4">
        {VIDEO_PARTS.map((part) => (
          <div key={part}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={`${ids}-${part}`} className="text-sm font-medium text-ink-soft">
                {PART_LABEL[part]}
              </label>
              <ApproveButton
                approved={video.approved.includes(part)}
                label={`${PART_LABEL[part]} del video ${number}`}
                onToggle={() =>
                  onChange((pack) =>
                    setApproval(pack, video.id, part, !video.approved.includes(part)),
                  )
                }
              />
            </div>
            <textarea
              id={`${ids}-${part}`}
              rows={ROWS[part]}
              maxLength={PLAN_LIMITS.text}
              className={`${AREA} w-full`}
              value={video[part]}
              onChange={(event) =>
                onChange((pack) => editPart(pack, video.id, part, event.target.value))
              }
            />
          </div>
        ))}
        <details className="rounded-xl border border-line p-3">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-primary-soft">
            Personalizar (opcional)
          </summary>
          <label htmlFor={`${ids}-note`} className={LABEL}>
            Una experiencia u opinión tuya, si quieres incluirla
          </label>
          <textarea
            id={`${ids}-note`}
            rows={3}
            maxLength={PLAN_LIMITS.text}
            className={`${AREA} w-full`}
            value={video.personalNote}
            onChange={(event) =>
              onChange((pack) => setPersonalNote(pack, video.id, event.target.value))
            }
          />
        </details>
      </div>
    </details>
  );
}

export function PackageStep({ pack, choice, voice, onChange, onExecution }: Props) {
  const ids = useId();
  const { done, total } = approvalProgress(pack);
  const requested = pack.requestedAt !== null && done === total;
  const cautions = NICHES.find((niche) => niche.id === choice.nicheId)?.cautions ?? [];

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-accent/60 bg-accent/10 p-5">
        <h2 className="text-2xl font-bold">{choice.name}</h2>
        <p className="mt-1 text-ink-soft">
          Paquete de 4 semanas: {pack.videos.length} videos ({pack.videosPerWeek} por semana), con
          estrategia, calendario, títulos, descripciones, guiones, concepto de miniatura y plan de
          producción.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {requested ? (
            <button type="button" onClick={onExecution} className={buttonClass("primary", "lg")}>
              Revisar estado o volver a solicitar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                onChange((current) => approveAndRequest(current, localToday()));
                onExecution();
              }}
              className={buttonClass("primary", "lg")}
            >
              Aprobar y solicitar trabajo a NEX
            </button>
          )}
          <span className="text-sm text-ink-muted">
            Aprobado: {done} de {total}
          </span>
        </div>
        <p className="mt-2 text-sm text-ink-muted">
          La aprobación se guarda en este navegador. En una empresa conectada, KYNOVA intentará
          registrar el pedido en el servidor; eso no produce, no publica ni gasta dinero. Revisar el
          detalle es opcional.
        </p>
        <p className="mt-3 flex flex-wrap gap-2">
          <Badge>{NARRATION_STATUS[pack.voice]}</Badge>
          <Badge tone="warning">Borrador de plantilla: sin investigar ni verificar</Badge>
        </p>
      </div>

      {voice !== pack.voice && (
        <p role="status" className="rounded-xl border border-line bg-surface p-3 text-sm">
          Este paquete está adaptado a «{VOICE_LABEL[pack.voice]}». Para adaptarlo a «
          {VOICE_LABEL[voice]}», elige el nicho otra vez (reemplaza este paquete). También puedes
          seguir con este.
        </p>
      )}
      {cautions.length > 0 && (
        <ul className="list-disc rounded-xl border border-line bg-surface p-3 pl-8 text-sm text-ink-muted">
          {cautions.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}

      <details className="rounded-2xl border border-line bg-surface p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Estrategia del canal</summary>
        <div className="mt-2 flex justify-end">
          <ApproveButton
            approved={pack.strategyApproved}
            label="estrategia"
            onToggle={() =>
              onChange((current) => ({ ...current, strategyApproved: !current.strategyApproved }))
            }
          />
        </div>
        <textarea
          aria-label="Estrategia del canal"
          rows={9}
          maxLength={PLAN_LIMITS.text}
          className={`${AREA} mt-2 w-full`}
          value={pack.strategy}
          onChange={(event) => onChange((current) => setStrategy(current, event.target.value))}
        />
      </details>

      <details className="rounded-2xl border border-line bg-surface p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Calendario</summary>
        <div className="mt-2 flex justify-end">
          <ApproveButton
            approved={pack.calendarApproved}
            label="calendario"
            onToggle={() =>
              onChange((current) => ({ ...current, calendarApproved: !current.calendarApproved }))
            }
          />
        </div>
        <ul className="mt-3 grid gap-2 md:grid-cols-2">
          {pack.videos.map((video) => (
            <li key={video.id} className="flex flex-wrap items-center gap-3">
              <input
                type="date"
                aria-label={`Fecha: ${video.title}`}
                className={FIELD}
                value={video.plannedDate}
                onChange={(event) =>
                  onChange((current) => setPlannedDate(current, video.id, event.target.value))
                }
              />
              <span className="min-w-0 flex-1 text-sm">{video.title}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-muted">
          Las fechas son de planificación: no programan ninguna publicación.
        </p>
      </details>

      <section aria-labelledby={`${ids}-videos`} className="space-y-2">
        <h3 id={`${ids}-videos`} className="font-semibold">
          Videos ({pack.videos.length}): abre uno para revisarlo o editarlo
        </h3>
        {pack.videos.map((video, position) => (
          <VideoCard key={video.id} video={video} number={position + 1} onChange={onChange} />
        ))}
      </section>
    </div>
  );
}
