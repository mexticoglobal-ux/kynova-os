// Spanish labels of the guided creator prototype. Spanish only for now: moving this copy to lib/i18n (8 languages) is
// pending and listed in docs/modules/creator-guiado.md.

import type { Interest, Level, RevenuePath, VideoPart, Voice } from "@/lib/contracts/creator-plan";

export const INTEREST_LABEL: Record<Interest, string> = {
  technology: "Tecnología",
  business: "Negocios",
  productivity: "Productividad",
  finance: "Finanzas personales",
  history: "Historia",
  science: "Ciencia",
  food: "Cocina",
};
export const VOICE_LABEL: Record<Voice, string> = { own: "Mi propia voz", synthetic: "Voz sintética", none: "Sin voz, texto en pantalla" };
export const GOAL_LABEL: Record<RevenuePath, string> = { ads: "Publicidad", affiliates: "Afiliados", services: "Mis servicios", products: "Mis productos" };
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
