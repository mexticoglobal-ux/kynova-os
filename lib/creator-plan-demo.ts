// DEMO research sample for the guided creator plan. EVERYTHING here is invented to show the experience: no search volume, no
// competition count and no revenue was measured or fetched. Replace it with a real source that returns the same shape.

import type { Level, Opportunity, ResearchSnapshot, RevenuePath, Signal } from "./contracts/creator-plan";

const DEMAND_SOURCE = "YouTube Data API (videos recientes y su rendimiento) y una fuente de tendencias, por confirmar";
const COMPETITION_SOURCE = "YouTube Data API (canales y videos del tema, frecuencia y tamaño)";
const REVENUE_SOURCE = "Analytics del propio canal y programas de afiliados reales; no existe una cifra pública fiable";

const demand = (level: Level, evidence: string): Signal => ({ level, evidence: `Ejemplo inventado: ${evidence}`, neededSource: DEMAND_SOURCE, isEstimate: true });
const competition = (level: Level, evidence: string): Signal => ({ level, evidence: `Ejemplo inventado: ${evidence}`, neededSource: COMPETITION_SOURCE, isEstimate: true });
const revenue = (level: Level, paths: RevenuePath[], evidence: string) => ({ level, paths, evidence: `Ejemplo inventado: ${evidence}`, neededSource: REVENUE_SOURCE, isEstimate: true });

const OPPORTUNITIES: Opportunity[] = [
  {
    id: "ai-small-business",
    name: "Herramientas de IA para negocios pequeños",
    angle: "Una tarea real del negocio resuelta en pantalla, con sus límites",
    audience: "Dueños de negocios pequeños que quieren ahorrar tiempo sin saber programar",
    interests: ["technology", "business", "productivity"],
    format: "screenRecording",
    hoursPerVideo: 4,
    voices: ["own", "synthetic"],
    demand: demand("high", "consultas sobre automatizar tareas en aumento"),
    competition: competition("medium", "muchos canales generales, pocos centrados en un tipo de negocio"),
    revenue: revenue("high", ["affiliates", "sponsorships", "ads", "referrals", "own"], "herramientas con programas de afiliados o referidos y marcas que patrocinan"),
    pillars: ["Atender clientes", "Vender más", "Ahorrar tiempo en la oficina"],
    risks: ["Las herramientas cambian rápido: cada guion necesita una verificación factual reciente."],
  },
  {
    id: "spreadsheets",
    name: "Hojas de cálculo para el trabajo diario",
    angle: "Un problema concreto y su plantilla en menos de ocho minutos",
    audience: "Personas que usan hojas de cálculo en el trabajo y se atascan",
    interests: ["productivity", "technology", "business"],
    format: "screenRecording",
    hoursPerVideo: 3,
    voices: ["own", "synthetic", "none"],
    demand: demand("medium", "búsquedas estables durante todo el año"),
    competition: competition("high", "tema muy cubierto por canales grandes"),
    revenue: revenue("medium", ["ads", "affiliates", "sponsorships", "own"], "publicidad y programas de afiliados; plantillas propias solo si existen"),
    pillars: ["Fórmulas que resuelven", "Plantillas listas", "Errores frecuentes"],
    risks: ["Competencia alta: hace falta un público específico para destacar."],
  },
  {
    id: "history-maps",
    name: "Historia explicada con mapas",
    angle: "Un cambio de fronteras contado como una historia con causas y consecuencias",
    audience: "Curiosos de la historia que prefieren verla en el mapa",
    interests: ["history", "science"],
    format: "slidesAnimation",
    hoursPerVideo: 8,
    voices: ["own", "synthetic"],
    demand: demand("high", "videos largos con buena permanencia"),
    competition: competition("medium", "pocos canales en español con mapas propios"),
    revenue: revenue("medium", ["ads", "sponsorships", "affiliates"], "publicidad en videos largos"),
    pillars: ["Fronteras que cambiaron", "Rutas comerciales", "Ciudades que desaparecieron"],
    risks: ["Producción lenta.", "Citar fuentes y no reutilizar mapas ajenos sin permiso."],
  },
  {
    id: "money-basics",
    name: "Dinero para quien empieza a trabajar",
    angle: "Decisiones cotidianas explicadas con ejemplos y sin recomendar inversiones",
    audience: "Personas de 20 a 30 años que quieren ordenar su sueldo",
    interests: ["finance", "productivity"],
    format: "narratedStock",
    hoursPerVideo: 5,
    voices: ["own"],
    demand: demand("high", "interés recurrente a inicio de mes y de año"),
    competition: competition("high", "mucha oferta de consejos genéricos"),
    revenue: revenue("high", ["ads", "sponsorships", "affiliates"], "anunciantes del sector"),
    pillars: ["Presupuesto", "Deudas", "Ahorro de emergencia"],
    risks: [
      "Tema sensible: YouTube indica que no monetiza personajes de IA que se presentan como expertos humanos en finanzas, salud, leyes o política.",
      "No es asesoría financiera: decirlo en cada video.",
    ],
  },
  {
    id: "budget-cooking",
    name: "Cocina económica vista desde arriba",
    angle: "Una semana de comidas con un presupuesto declarado",
    audience: "Estudiantes y familias que cuidan el gasto en comida",
    interests: ["food", "finance"],
    format: "narratedStock",
    hoursPerVideo: 6,
    voices: ["own", "synthetic", "none"],
    demand: demand("medium", "picos antes de inicio de clases"),
    competition: competition("medium", "muchas recetas, pocas con costo real"),
    revenue: revenue("medium", ["ads", "affiliates", "sponsorships"], "utensilios con programa de afiliados"),
    pillars: ["Menú semanal", "Una olla", "Sobras que se aprovechan"],
    risks: ["Necesita imágenes originales de las preparaciones; hoy no se producen."],
  },
  {
    id: "science-questions",
    name: "Preguntas de ciencia en cinco minutos",
    angle: "Una pregunta, un experimento mental y qué no sabemos todavía",
    audience: "Adolescentes y adultos curiosos",
    interests: ["science", "technology"],
    format: "slidesAnimation",
    hoursPerVideo: 5,
    voices: ["own", "synthetic"],
    demand: demand("medium", "interés constante en formatos cortos"),
    competition: competition("high", "gran volumen de canales automatizados"),
    revenue: revenue("low", ["ads", "sponsorships"], "ingreso principalmente publicitario"),
    pillars: ["El cuerpo humano", "El espacio", "Tecnología cotidiana"],
    risks: ["Riesgo alto de parecer contenido en serie: necesita investigación y guiones originales."],
  },
];

// The second sample only exists to show what a periodic refresh would look like: a few invented signals change.
const CHANGES: Record<string, Partial<Pick<Opportunity, "demand" | "competition">>> = {
  "ai-small-business": { competition: competition("high", "aparecieron varios canales nuevos del tema") },
  spreadsheets: { demand: demand("high", "pico por cierre de año") },
  "history-maps": { competition: competition("low", "dos canales del tema dejaron de publicar") },
  "budget-cooking": { demand: demand("high", "más interés por gastar menos en las fiestas") },
};

export const DEMO_SNAPSHOTS: readonly ResearchSnapshot[] = [
  { kind: "demo", id: "demo-a", label: "Muestra A", capturedAt: "2026-11-27", opportunities: OPPORTUNITIES },
  {
    kind: "demo",
    id: "demo-b",
    label: "Muestra B (actualización simulada, con fecha ficticia)",
    capturedAt: "2026-12-04",
    opportunities: OPPORTUNITIES.map((opportunity) => ({ ...opportunity, ...CHANGES[opportunity.id] })),
  },
];
