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

// Guided creator (prototype): choose → approve → execution request. Everything runs in this browser.

const STEPS = [
  { key: "choose", label: "1. Elige" },
  { key: "approve", label: "2. Aprueba" },
  { key: "execution", label: "3. Ejecución" },
] as const;
type Step = (typeof STEPS)[number]["key"];

export function GuidedCreator() {
  const { m } = useI18n();
  const { state, ready, actions } = useCreatorPlan();
  const [picked, setPicked] = useState<Step | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const hasPackage = Boolean(state.package && state.choice);
  // Where the person left off, unless they picked another step that is open.
  const resume: Step = !hasPackage ? "choose" : state.package?.requestedAt ? "execution" : "approve";
  const step = picked && (picked === "choose" || hasPackage) ? picked : resume;

  function go(next: Step) {
    setPicked(next);
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="space-y-4">
      <header className="card p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">Tu canal sin rostro con NEX</h1>
          <Badge tone="warning">Demostración</Badge>
          <span className="flex flex-1 flex-wrap justify-end gap-2">
            <Link href="/marketing" className={buttonClass("ghost", "md", "min-h-11")}>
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
              hasPackage && (
                <button type="button" onClick={() => setConfirmingReset(true)} className={buttonClass("secondary", "md", "min-h-11")}>
                  Empezar de cero
                </button>
              )
            )}
          </span>
        </div>
        <p className="mt-1 text-ink-muted">Elige una propuesta y aprueba el paquete para pedir su ejecución. Todo lo demás es opcional.</p>
        <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary-soft">Qué funciona y qué no existe todavía</summary>
          <ul className="list-disc space-y-1 pl-5 text-ink-soft">
            <li>Funciona, en este navegador: la recomendación por regla fija, el paquete de plantilla, la edición, las aprobaciones y el guardado.</li>
            <li>No disponible: investigación de mercado, redacción con IA, voz sintética, video, miniaturas, edición, métricas y publicación.</li>
            <li>No se conecta a YouTube ni a ningún servidor, no gasta dinero y no promete ingresos.</li>
          </ul>
        </details>
      </header>

      {!ready ? (
        <p role="status" className="text-sm text-ink-muted">
          {m.common.loading}
        </p>
      ) : (
        <>
          <nav aria-label="Pasos">
            <ol className="grid grid-cols-3 gap-2">
              {STEPS.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    disabled={item.key !== "choose" && !hasPackage}
                    aria-current={step === item.key ? "step" : undefined}
                    onClick={() => go(item.key)}
                    className={choiceClass(step === item.key, "w-full font-medium disabled:cursor-not-allowed disabled:opacity-50")}
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ol>
          </nav>

          <section className="card p-4 sm:p-6" aria-label={STEPS.find((item) => item.key === step)?.label}>
            {step === "choose" && (
              <div className="space-y-4">
                <NicheStep
                  profile={state.profile}
                  hasPackage={hasPackage}
                  onChoose={(choice) => {
                    actions.choose(choice);
                    go("approve");
                  }}
                />
                <ProfileStep profile={state.profile} onChange={actions.setProfile} />
              </div>
            )}
            {step === "approve" && state.package && state.choice && (
              <PackageStep pack={state.package} choice={state.choice} voice={state.profile.voice} onChange={actions.changePackage} onExecution={() => go("execution")} />
            )}
            {step === "execution" && state.package && state.choice && <ProgressStep pack={state.package} choice={state.choice} priority={state.profile.priority} onReview={() => go("approve")} />}
          </section>
        </>
      )}
    </div>
  );
}
