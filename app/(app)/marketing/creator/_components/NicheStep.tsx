"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { AREA, FIELD, LABEL } from "@/components/ui/form";
import { PLAN_LIMITS, type ClientProfile, type NicheChoice, type Signal } from "@/lib/contracts/creator-plan";
import { choiceFrom, customChoice, isChoiceComplete, rankOpportunities, rankWeights, videosPerWeekFor } from "@/lib/creator-plan";
import { DEMO_SNAPSHOTS } from "@/lib/creator-plan-demo";
import { LEVEL_LABEL, NARRATION_STATUS, PATH_LABEL, PATH_NOTE } from "./labels";

type Props = {
  profile: ClientProfile;
  snapshotId: string;
  choice: NicheChoice | null;
  hasPackage: boolean;
  onSnapshot: (id: string) => void;
  onChoose: (choice: NicheChoice) => void;
};

function SignalRow({ name, signal, date }: { name: string; signal: Signal; date: string }) {
  return (
    <div className="rounded-xl border border-line bg-shade p-3">
      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
        {name}: {LEVEL_LABEL[signal.level]}
        <Badge tone="warning">Estimación ficticia</Badge>
      </p>
      <p className="mt-1 text-sm text-ink-soft">{signal.evidence}</p>
      <p className="mt-1 text-xs text-ink-muted">
        Fecha de la muestra: {date}. Fuente real pendiente: {signal.neededSource}.
      </p>
    </div>
  );
}

export function NicheStep({ profile, snapshotId, choice, hasPackage, onSnapshot, onChoose }: Props) {
  const ids = useId();
  const [draft, setDraft] = useState<NicheChoice | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const index = Math.max(0, DEMO_SNAPSHOTS.findIndex((item) => item.id === snapshotId));
  const snapshot = DEMO_SNAPSHOTS[index];
  const ranked = rankOpportunities(profile, snapshot);
  const weights = rankWeights(profile.priority);
  const previous = index > 0 ? rankOpportunities(profile, DEMO_SNAPSHOTS[index - 1]) : null;
  const original = draft?.opportunityId ? snapshot.opportunities.find((item) => item.id === draft.opportunityId) : undefined;
  const edited = Boolean(draft && original && JSON.stringify(draft) !== JSON.stringify(choiceFrom(original)));

  const editorKey = draft ? (draft.opportunityId ?? "own") : null;
  useEffect(() => {
    if (editorKey) editor.current?.scrollIntoView({ block: "start" });
  }, [editorKey]);

  const field = (key: "name" | "audience" | "angle", label: string) => (
    <div>
      <label htmlFor={`${ids}-${key}`} className={LABEL}>
        {label}
      </label>
      <input id={`${ids}-${key}`} className={`${FIELD} w-full`} maxLength={PLAN_LIMITS.line} value={draft?.[key] ?? ""} onChange={(event) => setDraft((current) => (current ? { ...current, [key]: event.target.value } : current))} />
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">
          {snapshot.label} · {snapshot.capturedAt} · orden: ajuste a ti {weights.fit} %, demanda {weights.demand} %, competencia {weights.competition} %
          {weights.revenue > 0 ? `, ingresos ${weights.revenue} %.` : ". Los ingresos no influyen en el orden."}
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => onSnapshot(DEMO_SNAPSHOTS[(index + 1) % DEMO_SNAPSHOTS.length].id)} className={buttonClass("secondary", "md", "min-h-11")}>
            {index === 0 ? "Simular actualización semanal" : "Volver a la muestra A"}
          </button>
          <button type="button" onClick={() => setDraft(customChoice(profile))} className={buttonClass("secondary", "md", "min-h-11")}>
            Proponer mi propio nicho
          </button>
        </div>
      </div>

      {draft && (
        <div ref={editor} className="scroll-mt-24 space-y-4 rounded-2xl border border-accent/60 bg-surface p-4">
          <h3 className="font-semibold">{draft.opportunityId ? "Ajusta el nicho antes de preparar el paquete" : "Tu propio nicho"}</h3>
          {!draft.opportunityId && <p className="text-sm text-warning">Sin evidencia: nadie ha investigado este nicho. No hay señales de demanda, competencia ni ingresos.</p>}
          {edited && <p className="text-sm text-warning">Lo editaste: las señales mostradas corresponden a la recomendación original.</p>}
          {field("name", "Nombre del canal o nicho")}
          {field("audience", "Para quién es")}
          {field("angle", "Enfoque propio")}
          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className={LABEL}>Tres pilares de contenido</legend>
            {draft.pillars.map((pillar, position) => (
              <textarea
                key={position}
                aria-label={`Pilar ${position + 1}`}
                rows={2}
                maxLength={PLAN_LIMITS.line}
                className={`${AREA} w-full`}
                value={pillar}
                onChange={(event) => setDraft({ ...draft, pillars: draft.pillars.map((item, i) => (i === position ? event.target.value : item)) as NicheChoice["pillars"] })}
              />
            ))}
          </fieldset>
          <p className="text-sm text-ink-muted">
            {profile.hoursPerWeek === null
              ? `Cadencia sugerida: ${videosPerWeekFor(profile, draft)} video(s) por semana durante 4 semanas, con ≈${draft.hoursPerVideo} h estimadas por video (regla de demostración; no indicaste horas).`
              : `Con ≈${draft.hoursPerVideo} h por video (estimación) y tus ${profile.hoursPerWeek} h: ${videosPerWeekFor(profile, draft)} video(s) por semana, 4 semanas.`}
            {profile.hoursPerWeek !== null && draft.hoursPerVideo > profile.hoursPerWeek && " Ojo: un solo video ya supera tus horas."}
          </p>
          {hasPackage && <p className="text-sm text-warning">Preparar de nuevo reemplaza el paquete actual y sus aprobaciones.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!isChoiceComplete(draft)} onClick={() => onChoose(draft)} className={buttonClass("primary", "lg")}>
              {hasPackage ? "Reemplazar y preparar paquete" : "Preparar paquete completo"}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={buttonClass("secondary", "lg")}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <ol className="space-y-4">
        {ranked.map((item, position) => {
          const { opportunity } = item;
          const before = previous?.findIndex((other) => other.opportunity.id === opportunity.id);
          const move = before === undefined ? 0 : before - position;
          return (
            <li key={opportunity.id} className="rounded-2xl border border-line bg-surface p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="flex flex-wrap items-center gap-2">
                    <Badge tone={position === 0 ? "primary" : "neutral"}>#{position + 1}</Badge>
                    <span className="text-lg font-semibold">{opportunity.name}</span>
                    {move !== 0 && <Badge tone={move > 0 ? "success" : "danger"}>{move > 0 ? `Sube ${move}` : `Baja ${-move}`}</Badge>}
                    {choice?.opportunityId === opportunity.id && <Badge tone="success">Elegido</Badge>}
                  </p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {opportunity.angle}. Para: {opportunity.audience.toLowerCase()}.
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-2xl font-bold">{item.score}/100</p>
                  <p className="text-xs text-ink-muted">Ajuste a ti {item.fit} %</p>
                </div>
              </div>
              <ul className="mt-3 flex flex-wrap gap-2">
                <li>
                  <Badge>{NARRATION_STATUS[profile.voice]}</Badge>
                </li>
                {item.reasons.map((reason) => (
                  <li key={reason.text}>
                    <Badge tone={reason.ok ? "success" : "neutral"}>
                      {reason.ok ? "✓" : "✕"} {reason.text}
                    </Badge>
                  </li>
                ))}
              </ul>
              <details className="mt-3" open={position === 0}>
                <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-primary-soft">Evidencia y riesgos</summary>
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <SignalRow name="Demanda" signal={opportunity.demand} date={snapshot.capturedAt} />
                  <SignalRow name="Competencia" signal={opportunity.competition} date={snapshot.capturedAt} />
                </div>
                <ul className="mt-2 list-disc pl-5 text-sm text-ink-muted">
                  {opportunity.risks.map((risk) => (
                    <li key={risk}>{risk}</li>
                  ))}
                </ul>
              </details>
              <details open={position === 0 && profile.priority === "monetize"}>
                <summary className="min-h-11 cursor-pointer py-2 text-sm font-medium text-primary-soft">Monetización (opcional): vías que podrían encajar</summary>
                <div className="mt-2 grid gap-3 lg:grid-cols-2">
                  <SignalRow name="Potencial de ingresos" signal={opportunity.revenue} date={snapshot.capturedAt} />
                  <ul className="space-y-1 text-sm">
                    {opportunity.revenue.paths.map((path) => (
                      <li key={path}>
                        <span className="font-medium">{PATH_LABEL[path]}.</span> <span className="text-ink-muted">{PATH_NOTE[path]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <p className="mt-3 text-sm text-ink-soft">No se muestra ninguna cifra de ingresos: no hay fuente para calcularla y no se garantiza ninguno.</p>
              </details>
              <button type="button" onClick={() => setDraft(choiceFrom(opportunity))} className={buttonClass(position === 0 ? "primary" : "secondary", "md", "mt-3 min-h-11")}>
                Elegir y ajustar
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
