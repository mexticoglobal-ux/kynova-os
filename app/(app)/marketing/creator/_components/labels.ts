// Spanish labels of the guided creator prototype. Spanish only for now: moving this copy to lib/i18n (8 languages) is
// pending and listed in docs/modules/creator-guiado.md.

import type { BadgeTone } from "@/components/ui/Badge";
import type { TaskStatus } from "@/lib/contracts/creator-execution";
import type { Interest, NexJob, Priority, RevenuePath, VideoPart, Voice } from "@/lib/contracts/creator-plan";

export const INTEREST_LABEL: Record<Interest, string> = {
  technology: "Tecnología",
  business: "Negocios",
  productivity: "Productividad",
  finance: "Finanzas personales",
  history: "Historia",
  science: "Ciencia",
  food: "Cocina",
};
export const VOICE_LABEL: Record<Voice, string> = { synthetic: "Voz sintética", own: "Mi propia voz (opcional)", none: "Sin voz, texto en pantalla" };
/** The narration of a package, as the state of that piece of work. */
export const NARRATION_STATUS: Record<Voice, string> = { synthetic: "Voz sintética: pendiente de NEX", none: "Texto en pantalla: pendiente de NEX", own: "Tu voz: opcional" };
export const PRIORITY_LABEL: Record<Priority, string> = { content: "Crear contenido", audience: "Hacer crecer la audiencia", monetize: "Monetizar" };
export const PATH_LABEL: Record<RevenuePath, string> = { ads: "Anuncios de YouTube", sponsorships: "Patrocinios", affiliates: "Afiliados", referrals: "Referidos" };
export const PATH_NOTE: Record<RevenuePath, string> = {
  ads: "Requiere entrar al Programa de Partners y cumplir sus políticas.",
  sponsorships: "Una marca paga por aparecer; debe declararse.",
  affiliates: "Comisión por recomendar productos de terceros; debe declararse.",
  referrals: "Recompensa por invitar a un servicio de un tercero, según sus condiciones.",
};
export const JOB_LABEL: Record<NexJob, string> = {
  research: "Investigación y fuentes",
  factCheck: "Revisión factual",
  narration: "Narración (voz sintética o texto en pantalla)",
  video: "Producción del video",
  thumbnail: "Miniatura",
  editing: "Edición y subtítulos",
};
export const TASK_STATUS: Record<TaskStatus, { label: string; tone: BadgeTone; meaning: string }> = {
  blocked: { label: "Bloqueada", tone: "warning", meaning: "Guardada en el servidor, pero falta algo para que pueda arrancar." },
  queued: { label: "En cola", tone: "primary", meaning: "Lista y esperando a que un proceso del servidor la tome." },
  running: { label: "En curso", tone: "primary", meaning: "Un proceso del servidor la está trabajando." },
  completed: { label: "Completada", tone: "success", meaning: "El servidor guardó un resultado." },
  failed: { label: "Falló", tone: "danger", meaning: "Se intentó y no se obtuvo un resultado." },
  cancelled: { label: "Cancelada", tone: "neutral", meaning: "Se descartó sin ejecutarse." },
};

/** What is missing, today, for any task to run. Known from the code itself; nothing here reads the deployment's configuration. */
export const MISSING_TO_EXECUTE: readonly string[] = [
  "Aplicar la migración de tareas en la base (preparada, sin aplicar ni probar).",
  "Un proceso que tome las tareas: no hay cola, cron ni worker.",
  "Evaluar y activar el prompt de guiones (hoy en borrador).",
  "Activación por empresa, llave del proveedor y presupuesto de IA aprobado (no comprobados aquí).",
  "Fuente de investigación, voz, video, miniaturas y edición: no existen.",
];

export const PART_LABEL: Record<VideoPart, string> = {
  idea: "Idea",
  title: "Título",
  description: "Descripción",
  script: "Guion",
  thumbnail: "Concepto de miniatura",
  production: "Plan de producción",
};
