"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { AREA, FIELD, LABEL } from "@/components/ui/form";
import { PLAN_LIMITS, type ClientProfile, type NicheChoice } from "@/lib/contracts/creator-plan";
import {
  FORMAT_NAME,
  OWN_CHOICE,
  choiceFrom,
  completeChoice,
  suggestNiches,
  videosPerWeekFor,
  type Suggestion,
} from "@/lib/creator-plan";
import { NICHES } from "@/lib/creator-plan-demo";
import { NARRATION_STATUS } from "./labels";

type Props = {
  profile: ClientProfile;
  hasPackage: boolean;
  onChoose: (choice: NicheChoice) => void;
};

export function NicheStep({ profile, hasPackage, onChoose }: Props) {
  const ids = useId();
  const [draft, setDraft] = useState<NicheChoice | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const [recommended, ...others] = suggestNiches(profile, NICHES);

  const editorKey = draft ? (draft.nicheId ?? "own") : null;
  useEffect(() => {
    if (editorKey) editor.current?.scrollIntoView({ block: "start" });
  }, [editorKey]);

  const plan = (suggestion: Suggestion) => {
    const choice = choiceFrom(suggestion.niche);
    return `${FORMAT_NAME[choice.format]} · ${videosPerWeekFor(profile, choice)} video(s) por semana`;
  };

  const field = (key: "name" | "audience" | "angle", label: string) => (
    <div>
      <label htmlFor={`${ids}-${key}`} className={LABEL}>
        {label}
      </label>
      <input
        id={`${ids}-${key}`}
        className={`${FIELD} w-full`}
        maxLength={PLAN_LIMITS.line}
        value={draft?.[key] ?? ""}
        onChange={(event) =>
          setDraft((current) => (current ? { ...current, [key]: event.target.value } : current))
        }
      />
    </div>
  );

  return (
    <div className="space-y-5">
      {hasPackage && (
        <p className="text-sm text-warning">
          Ya tienes un paquete. Elegir otra opción lo reemplaza, con sus aprobaciones.
        </p>
      )}

      {draft && (
        <div
          ref={editor}
          className="scroll-mt-24 space-y-4 rounded-2xl border border-accent/60 bg-surface p-4"
        >
          <h2 className="font-semibold">
            {draft.nicheId ? "Editar antes de preparar" : "Tu propio nicho"}
          </h2>
          <p className="text-sm text-ink-muted">
            {draft.nicheId
              ? "Cambia lo que quieras."
              : "Solo hace falta el nombre: lo demás es opcional."}
          </p>
          {field("name", "Nombre del canal o nicho")}
          {field("audience", "Para quién es (opcional)")}
          {field("angle", "Enfoque (opcional)")}
          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className={LABEL}>Pilares de contenido (opcional)</legend>
            {draft.pillars.map((pillar, position) => (
              <textarea
                key={position}
                aria-label={`Pilar ${position + 1}`}
                rows={2}
                maxLength={PLAN_LIMITS.line}
                className={`${AREA} w-full`}
                value={pillar}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    pillars: draft.pillars.map((item, i) =>
                      i === position ? event.target.value : item,
                    ) as NicheChoice["pillars"],
                  })
                }
              />
            ))}
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={draft.name.trim() === ""}
              onClick={() => onChoose(completeChoice(draft))}
              className={buttonClass("primary", "lg")}
            >
              Preparar paquete
            </button>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className={buttonClass("secondary", "lg")}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <article
        className="rounded-2xl border border-accent/60 bg-accent/10 p-5"
        aria-label="Recomendación"
      >
        <p className="flex flex-wrap items-center gap-2">
          <Badge tone="primary">Recomendación por defecto</Badge>
          <Badge tone="warning">Investigación de mercado: no disponible</Badge>
        </p>
        <h2 className="mt-3 text-2xl font-bold">{recommended.niche.name}</h2>
        <p className="mt-1 text-ink-soft">
          {recommended.niche.angle}. Para: {recommended.niche.audience.toLowerCase()}.
        </p>
        <p className="mt-3 font-medium">{plan(recommended)}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onChoose(choiceFrom(recommended.niche))}
            className={buttonClass("primary", "lg")}
          >
            Elegir y preparar paquete
          </button>
          <button
            type="button"
            onClick={() => setDraft(choiceFrom(recommended.niche))}
            className={buttonClass("secondary", "lg")}
          >
            Editar antes
          </button>
        </div>
        <ul className="mt-4 flex flex-wrap gap-2">
          <li>
            <Badge>{NARRATION_STATUS[profile.voice]}</Badge>
          </li>
          {recommended.reasons.map((reason) => (
            <li key={reason}>
              <Badge>{reason}</Badge>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-ink-muted">
          La elige una regla fija (tus temas, horas, tema sensible y esfuerzo supuesto). NEX todavía
          no investiga: no hay datos de demanda, competencia ni ingresos.
        </p>
      </article>

      <details className="rounded-2xl border border-line bg-surface p-4">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">
          Otras opciones ({others.length}) o proponer la tuya
        </summary>
        <ul className="mt-3 space-y-3">
          {others.map((suggestion) => (
            <li
              key={suggestion.niche.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-shade p-3"
            >
              <span className="min-w-0 flex-1 basis-60">
                <span className="block font-medium">{suggestion.niche.name}</span>
                <span className="block text-sm text-ink-muted">
                  {plan(suggestion)} · {suggestion.reasons.join(" · ")}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Elegir: ${suggestion.niche.name}`}
                onClick={() => onChoose(choiceFrom(suggestion.niche))}
                className={buttonClass("secondary", "md", "min-h-11")}
              >
                Elegir
              </button>
              <button
                type="button"
                aria-label={`Editar: ${suggestion.niche.name}`}
                onClick={() => setDraft(choiceFrom(suggestion.niche))}
                className={buttonClass("ghost", "md", "min-h-11")}
              >
                Editar
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => setDraft(OWN_CHOICE)}
          className={buttonClass("secondary", "md", "mt-3 min-h-11")}
        >
          Proponer mi propio nicho
        </button>
      </details>
    </div>
  );
}
