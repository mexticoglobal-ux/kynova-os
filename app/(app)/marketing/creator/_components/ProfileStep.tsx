"use client";

import { choiceClass } from "@/components/ui/choice";
import {
  INTERESTS,
  PRIORITIES,
  VOICES,
  WEEKLY_HOURS,
  type ClientProfile,
} from "@/lib/contracts/creator-plan";
import { INTEREST_LABEL, PRIORITY_LABEL, VOICE_LABEL } from "./labels";

type Props = { profile: ClientProfile; onChange: (patch: Partial<ClientProfile>) => void };

function Question<T extends string | number>({
  title,
  options,
  isOn,
  label,
  onPick,
}: {
  title: string;
  options: readonly T[];
  isOn: (value: T) => boolean;
  label: (value: T) => string;
  onPick: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium text-ink-soft">{title}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={isOn(value)}
            onClick={() => onPick(value)}
            className={choiceClass(isOn(value), "min-h-11")}
          >
            {label(value)}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Optional adjustments: the recommendation works without touching any of them. */
export function ProfileStep({ profile, onChange }: Props) {
  return (
    <details className="rounded-2xl border border-line bg-surface p-4">
      <summary className="min-h-11 cursor-pointer py-2 font-medium">
        Ajustes opcionales: temas, voz, horas y prioridad
      </summary>
      <div className="mt-3 space-y-5">
        <Question
          title="Temas que te interesan (opcional)"
          options={INTERESTS}
          isOn={(value) => profile.interests.includes(value)}
          label={(value) => INTEREST_LABEL[value]}
          onPick={(value) =>
            onChange({
              interests: profile.interests.includes(value)
                ? profile.interests.filter((item) => item !== value)
                : [...profile.interests, value],
            })
          }
        />
        <Question
          title="Narración (por defecto, voz sintética)"
          options={VOICES}
          isOn={(value) => profile.voice === value}
          label={(value) => VOICE_LABEL[value]}
          onPick={(voice) => onChange({ voice })}
        />
        <Question
          title="Horas a la semana (opcional)"
          options={WEEKLY_HOURS}
          isOn={(value) => profile.hoursPerWeek === value}
          label={(value) => `${value} horas`}
          onPick={(value) =>
            onChange({ hoursPerWeek: profile.hoursPerWeek === value ? null : value })
          }
        />
        <Question
          title="Prioridad (opcional)"
          options={PRIORITIES}
          isOn={(value) => profile.priority === value}
          label={(value) => PRIORITY_LABEL[value]}
          onPick={(value) => onChange({ priority: profile.priority === value ? null : value })}
        />
        <p className="text-sm text-ink-muted">
          Un canal no obliga a vender nada. Ningún nicho necesita tu voz.
        </p>
      </div>
    </details>
  );
}
