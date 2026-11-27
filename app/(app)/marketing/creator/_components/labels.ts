// Spanish labels of the guided creator prototype. Spanish only for now: moving this copy to lib/i18n (8 languages) is
// pending and listed in docs/modules/creator-guiado.md.

import type { Interest, Level, NexTask, Priority, RevenuePath, VideoPart, Voice } from "@/lib/contracts/creator-plan";

export const INTEREST_LABEL: Record<Interest, string> = {
  technology: "Tecnología",
  business: "Negocios",
  productivity: "Productividad",
  finance: "Finanzas personales",
  history: "Historia",
  science: "Ciencia",
  food: "Cocina",
};
export const VOICE_LABEL: Record<Voice, string> = { own: "Mi propia voz (opcional)", synthetic: "Voz sintética", none: "Sin voz, texto en pantalla" };
/** The narration of a package, as the state of that piece of work. */
export const NARRATION_STATUS: Record<Voice, string> = { synthetic: "Voz sintética: pendiente de NEX", none: "Texto en pantalla: pendiente de NEX", own: "Tu voz: opcional" };
export const PRIORITY_LABEL: Record<Priority, string> = { content: "Crear contenido", audience: "Hacer crecer la audiencia", monetize: "Monetizar" };
export const PATH_LABEL: Record<RevenuePath, string> = {
  ads: "Anuncios de YouTube",
  sponsorships: "Patrocinios",
  affiliates: "Afiliados",
  own: "Productos o servicios propios",
  referrals: "Referidos",
};
export const PATH_NOTE: Record<RevenuePath, string> = {
  ads: "Requiere entrar al Programa de Partners y cumplir sus políticas.",
  sponsorships: "Una marca paga por aparecer; debe declararse.",
  affiliates: "Comisión por recomendar productos de terceros, no tuyos; debe declararse.",
  own: "Solo si ya tienes algo propio que ofrecer o decides crearlo. No se da por hecho.",
  referrals: "Recompensa por invitar a un servicio de un tercero, según sus condiciones. Ninguno es obligatorio.",
};
export const NEX_TASK_LABEL: Record<NexTask, string> = {
  research: "Investigación",
  sources: "Fuentes",
  analysis: "Análisis",
  demonstration: "Demostración",
  factCheck: "Revisión factual",
};
export const LEVEL_LABEL: Record<Level, string> = { low: "Baja", medium: "Media", high: "Alta" };
export const PART_LABEL: Record<VideoPart, string> = {
  idea: "Idea",
  title: "Título",
  description: "Descripción",
  script: "Guion",
  thumbnail: "Concepto de miniatura",
  production: "Plan de producción",
};

// A native <progress> in the product colors (the browser default ignores the theme).
export const BAR = "mt-2 block h-2 w-full appearance-none overflow-hidden rounded-full bg-shade [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-shade [&::-webkit-progress-value]:bg-primary";
