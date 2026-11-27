"use client";

import { buttonClass } from "@/components/ui/Button";
import { choiceClass } from "@/components/ui/choice";
import { INTERESTS, PRIORITIES, VOICES, WEEKLY_HOURS, type ClientProfile } from "@/lib/contracts/creator-plan";
import { INTEREST_LABEL, PRIORITY_LABEL, VOICE_LABEL } from "./labels";

type Props = { profile: ClientProfile; onChange: (patch: Partial<ClientProfile>) => void; onDone: () => void };

function Question<T extends string | number>({ title, options, isOn, label, onPick }: { title: string; options: readonly T[]; isOn: (value: T) => boolean; label: (value: T) => string; onPick: (value: T) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-ink-soft">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((value) => (
          <button key={value} type="button" aria-pressed={isOn(value)} onClick={() => onPick(value)} className={choiceClass(isOn(value), "min-h-11")}>
            {label(value)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function ProfileStep({ profile, onChange, onDone }: Props) {
  const ready = profile.interests.length > 0;
  return (
    <div className="space-y-6">
      <Question
        title="¿Qué temas te interesan? (elige uno o varios)"
        options={INTERESTS}
        isOn={(value) => profile.interests.includes(value)}
        label={(value) => INTEREST_LABEL[value]}
        onPick={(value) =>
          onChange({ interests: profile.interests.includes(value) ? profile.interests.filter((item) => item !== value) : [...profile.interests, value] })
        }
      />
      <div>
        <Question title="¿Cómo quieres narrar?" options={VOICES} isOn={(value) => profile.voice === value} label={(value) => VOICE_LABEL[value]} onPick={(voice) => onChange({ voice })} />
        <p className="mt-2 text-sm text-ink-muted">Ningún nicho necesita tu voz. La voz sintética y los textos en pantalla los preparará NEX; en esta demostración están pendientes.</p>
      </div>
      <div>
        <Question
          title="¿Cuántas horas a la semana puedes dedicar? (opcional)"
          options={WEEKLY_HOURS}
          isOn={(value) => profile.hoursPerWeek === value}
          label={(value) => `${value} horas`}
          onPick={(value) => onChange({ hoursPerWeek: profile.hoursPerWeek === value ? null : value })}
        />
        <p className="mt-2 text-sm text-ink-muted">Si no lo indicas, se te sugiere una cadencia según el nicho que elijas.</p>
      </div>
      <div>
        <Question
          title="¿Qué quieres priorizar? (opcional)"
          options={PRIORITIES}
          isOn={(value) => profile.priority === value}
          label={(value) => PRIORITY_LABEL[value]}
          onPick={(value) => onChange({ priority: profile.priority === value ? null : value })}
        />
        <p className="mt-2 text-sm text-ink-muted">Puedes dejarlo sin elegir. Un canal no obliga a vender: si quieres ganar dinero, NEX propondrá vías según el canal.</p>
      </div>
      <Question
        title="¿Presupuesto inicial?"
        options={["zero", "low"] as const}
        isOn={(value) => profile.budget === value}
        label={(value) => (value === "zero" ? "Sin gasto" : "Bajo, y apruebo cada gasto")}
        onPick={(budget) => onChange({ budget })}
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!ready} onClick={onDone} className={buttonClass("primary", "lg")}>
          Ver oportunidades
        </button>
        {!ready && <p className="text-sm text-ink-muted">Elige al menos un tema.</p>}
      </div>
    </div>
  );
}
