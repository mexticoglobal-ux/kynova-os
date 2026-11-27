"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n } from "@/components/i18n/I18nProvider";
import { Badge } from "@/components/ui/Badge";
import { buttonClass } from "@/components/ui/Button";
import { choiceClass } from "@/components/ui/choice";
import { NicheStep } from "./NicheStep";
import { PackageStep } from "./PackageStep";
import { ProfileStep } from "./ProfileStep";
import { ProgressStep } from "./ProgressStep";
import { useCreatorPlan } from "./useCreatorPlan";

// Guided creator (prototype): starting point → niche → package and approvals → progress. Everything runs in this browser.

const STEPS = [
  { key: "profile", label: "1. Tu punto de partida", time: "≈2 min" },
  { key: "niche", label: "2. Nicho", time: "≈3 min" },
  { key: "package", label: "3. Paquete y aprobación", time: "≈4 min" },
  { key: "progress", label: "4. Progreso", time: "continuo" },
] as const;
type Step = (typeof STEPS)[number]["key"];

export function GuidedCreator() {
  const { m } = useI18n();
  const { state, ready, actions } = useCreatorPlan();
  const [picked, setPicked] = useState<Step | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const available: Record<Step, boolean> = { profile: true, niche: state.profileDone && state.profile.interests.length > 0, package: Boolean(state.package), progress: Boolean(state.package) };
  // Where the person left off, unless they picked another step that is open.
  const resume: Step = state.package ? "package" : available.niche ? "niche" : "profile";
  const step = picked && available[picked] ? picked : resume;

  function go(next: Step) {
    setPicked(next);
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="space-y-6">
      <header className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">Crea el plan de tu canal con NEX</h1>
          <Badge tone="warning">Prototipo de demostración</Badge>
        </div>
        <p className="mt-2 text-ink-muted">De tus temas a un paquete de cuatro semanas listo para revisar. Objetivo: menos de 10 minutos.</p>
        <details className="mt-3 rounded-xl border border-line bg-surface p-3 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium">Qué es real aquí y qué es demostración</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-ink-soft">
            <li>Real, en este navegador: tus respuestas, el cálculo del ajuste a ti, la edición, las aprobaciones y las etapas.</li>
            <li>Ficticio: demanda, competencia, potencial de ingresos, evidencias, la actualización semanal y las métricas de ejemplo.</li>
            <li>Plantillas: la estrategia, el calendario y los videos. Ningún modelo de IA los escribe y NEX no investiga todavía.</li>
            <li>Pendiente de NEX: investigación, fuentes, análisis, demostraciones, revisión factual, voz sintética y textos en pantalla. No es una tarea tuya.</li>
            <li>No existe aquí: producir videos, conectar YouTube, publicar, programar, pagar ni guardar en un servidor.</li>
          </ul>
        </details>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/marketing" className={buttonClass("secondary", "md", "min-h-11")}>
            Volver a Marketing
          </Link>
          {confirmingReset ? (
            <>
              <button
                type="button"
                onClick={() => {
                  actions.reset();
                  setPicked(null);
                  setConfirmingReset(false);
                }}
                className={buttonClass("primary", "md", "min-h-11")}
              >
                Confirmar: borrar este plan
              </button>
              <button type="button" onClick={() => setConfirmingReset(false)} className={buttonClass("secondary", "md", "min-h-11")}>
                Cancelar
              </button>
            </>
          ) : (
            state.profileDone && (
              <button type="button" onClick={() => setConfirmingReset(true)} className={buttonClass("secondary", "md", "min-h-11")}>
                Empezar de cero
              </button>
            )
          )}
        </div>
      </header>

      {!ready ? (
        <p role="status" className="text-sm text-ink-muted">
          {m.common.loading}
        </p>
      ) : (
        <>
          <nav aria-label="Pasos">
            <ol className="grid gap-2 sm:grid-cols-4">
              {STEPS.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    disabled={!available[item.key]}
                    aria-current={step === item.key ? "step" : undefined}
                    onClick={() => go(item.key)}
                    className={choiceClass(step === item.key, "h-full w-full disabled:cursor-not-allowed disabled:opacity-50")}
                  >
                    <span className="block font-medium">{item.label}</span>
                    <span className="text-xs text-ink-muted">{item.time}</span>
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <section className="card p-5 sm:p-6" aria-label={STEPS.find((item) => item.key === step)?.label}>
            {step === "profile" && (
              <ProfileStep
                profile={state.profile}
                onChange={actions.setProfile}
                onDone={() => {
                  actions.finishProfile();
                  go("niche");
                }}
              />
            )}
            {step === "niche" && (
              <NicheStep
                profile={state.profile}
                snapshotId={state.snapshotId}
                choice={state.choice}
                hasPackage={Boolean(state.package)}
                onSnapshot={actions.setSnapshot}
                onChoose={(choice) => {
                  actions.choose(choice);
                  go("package");
                }}
              />
            )}
            {step === "package" && state.package && <PackageStep pack={state.package} voice={state.profile.voice} onChange={actions.changePackage} onProgress={() => go("progress")} />}
            {step === "progress" && state.package && state.choice && <ProgressStep pack={state.package} choice={state.choice} priority={state.profile.priority} onChange={actions.changePackage} onReview={() => go("package")} />}
          </section>
        </>
      )}
    </div>
  );
}
