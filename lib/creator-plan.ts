// Pure logic of the guided creator plan. No React, no storage, no network, no model: ranking, the template package,
// approvals, progress and the rule-based adjustment. Every function returns a new value.

import { addDays, isIsoDate, nextStage, weekStart } from "./creator";
import { FACELESS_FORMATS, PRODUCTION_STAGES } from "./contracts/creator";
import {
  INTERESTS,
  PLAN_LIMITS,
  REVENUE_PATHS,
  VIDEO_PARTS,
  VOICES,
  WEEKLY_HOURS,
  type ChannelPackage,
  type ClientProfile,
  type CreatorPlanState,
  type Level,
  type NicheChoice,
  type Opportunity,
  type PlanVideo,
  type ResearchSnapshot,
  type VideoPart,
} from "./contracts/creator-plan";

// ---------------------------------------------------------------------------------------------------------
// Ranking. The fit with the client is computed from their answers; the market signals come from the snapshot.
// ---------------------------------------------------------------------------------------------------------

export const RANK_WEIGHTS = { fit: 45, demand: 25, competition: 20, revenue: 10 } as const;

const LEVEL_SCORE: Record<Level, number> = { low: 0, medium: 0.5, high: 1 };

export type FitReason = { ok: boolean; text: string };
export type RankedOpportunity = { opportunity: Opportunity; score: number; fit: number; reasons: FitReason[] };

export function fitOf(profile: ClientProfile, opportunity: Opportunity): { fit: number; reasons: FitReason[] } {
  const interest = opportunity.interests.some((item) => profile.interests.includes(item));
  const voice = opportunity.voices.includes(profile.voice);
  const time = opportunity.hoursPerVideo <= profile.hoursPerWeek;
  const goal = opportunity.revenue.paths.includes(profile.goal);
  const fit = (interest ? 0.4 : 0) + (voice ? 0.2 : 0) + (time ? 0.25 : 0) + (goal ? 0.15 : 0);
  return {
    fit,
    reasons: [
      { ok: interest, text: interest ? "Coincide con tus temas" : "No está entre tus temas" },
      { ok: voice, text: voice ? "Compatible con la voz que elegiste" : "Pide un tipo de voz distinto al tuyo" },
      { ok: time, text: time ? `Un video semanal cabe en tus ${profile.hoursPerWeek} h` : `Un video (≈${opportunity.hoursPerVideo} h) supera tus ${profile.hoursPerWeek} h semanales` },
      { ok: goal, text: goal ? "Tiene la vía de ingresos que buscas" : "No incluye la vía de ingresos que buscas" },
    ],
  };
}

export function rankOpportunities(profile: ClientProfile, snapshot: ResearchSnapshot): RankedOpportunity[] {
  return snapshot.opportunities
    .map((opportunity) => {
      const { fit, reasons } = fitOf(profile, opportunity);
      const score =
        fit * RANK_WEIGHTS.fit +
        LEVEL_SCORE[opportunity.demand.level] * RANK_WEIGHTS.demand +
        (1 - LEVEL_SCORE[opportunity.competition.level]) * RANK_WEIGHTS.competition +
        LEVEL_SCORE[opportunity.revenue.level] * RANK_WEIGHTS.revenue;
      return { opportunity, score: Math.round(score), fit: Math.round(fit * 100), reasons };
    })
    .sort((a, b) => b.score - a.score || a.opportunity.name.localeCompare(b.opportunity.name));
}

// ---------------------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------------------

export const DEFAULT_PROFILE: ClientProfile = { interests: [], voice: "own", hoursPerWeek: 6, goal: "ads", budget: "zero" };

export function emptyPlan(snapshotId: string): CreatorPlanState {
  return { version: 1, profile: { ...DEFAULT_PROFILE, interests: [] }, profileDone: false, snapshotId, choice: null, package: null };
}

export function choiceFrom(opportunity: Opportunity): NicheChoice {
  const { id, name, angle, audience, pillars, format, hoursPerVideo } = opportunity;
  return { opportunityId: id, name, angle, audience, pillars: [...pillars], format, hoursPerVideo };
}

export function customChoice(profile: ClientProfile): NicheChoice {
  return { opportunityId: null, name: "", angle: "", audience: "", pillars: ["", "", ""], format: "narratedStock", hoursPerVideo: Math.min(4, profile.hoursPerWeek) };
}

export const isChoiceComplete = (choice: NicheChoice): boolean =>
  [choice.name, choice.audience, choice.angle, ...choice.pillars].every((text) => text.trim() !== "");

export const videosPerWeekFor = (profile: ClientProfile, choice: NicheChoice): number => Math.min(3, Math.max(1, Math.floor(profile.hoursPerWeek / choice.hoursPerVideo)));

// ---------------------------------------------------------------------------------------------------------
// Package. A TEMPLATE draft, not model output: it states no fact about the topic and leaves what must be real in brackets.
// ---------------------------------------------------------------------------------------------------------

const TITLE_PATTERNS = [
  (pillar: string) => `${pillar}: por dónde empezar`,
  (pillar: string) => `${pillar}: el error que conviene evitar`,
  (pillar: string) => `${pillar}: un ejemplo real paso a paso`,
  (pillar: string) => `${pillar}: lo que me hubiera gustado saber`,
] as const;

const VOICE_STEP = { own: "Grabar tu voz", synthetic: "Generar y revisar la voz sintética", none: "Preparar los textos en pantalla" } as const;
const FORMAT_STEP = {
  narratedStock: "Grabar o reunir imágenes con permiso de uso",
  screenRecording: "Grabar la pantalla con datos de ejemplo",
  slidesAnimation: "Diseñar diapositivas o animaciones propias",
  ttsCompilation: "Preparar material propio y revisar licencias",
} as const;

function draftVideo(choice: NicheChoice, profile: ClientProfile, index: number, plannedDate: string): PlanVideo {
  const pillar = choice.pillars[index % 3];
  const title = TITLE_PATTERNS[Math.floor(index / 3) % TITLE_PATTERNS.length](pillar).slice(0, PLAN_LIMITS.name);
  const hours = choice.hoursPerVideo;
  return {
    id: `plan-video-${index + 1}`,
    pillar,
    plannedDate,
    idea: `Resolver una duda concreta sobre «${pillar.toLowerCase()}» para ${choice.audience.toLowerCase()}, con el enfoque: ${choice.angle.toLowerCase()}.`,
    title,
    description: `${title}. En este video del canal «${choice.name}» verás un caso concreto y qué hacer después.\n\nCapítulos: [completar tras editar]\nFuentes: [añadir las que uses]`,
    script: [
      `GANCHO (0:00–0:15)\nSi ${pillar.toLowerCase()} te está costando, en este video vas a ver [el resultado concreto que se puede mostrar].`,
      `DESARROLLO\n1. El problema, con un caso real: [tu ejemplo].\n2. Cómo resolverlo en tres pasos: [paso 1] · [paso 2] · [paso 3].\n3. Cuándo esto no funciona: [tu experiencia].`,
      `CIERRE\nCuéntame en los comentarios tu caso. El siguiente video trata de ${choice.pillars[(index + 1) % 3].toLowerCase()}.`,
    ].join("\n\n"),
    thumbnail: `Texto grande (máx. 4 palabras): «${pillar}». Imagen propia que muestre el antes y el después. Alto contraste, sin rostros.`,
    production: [
      `1. Completar los corchetes y tu aporte propio (≈${Math.max(0.5, hours * 0.25)} h)`,
      `2. ${VOICE_STEP[profile.voice]} (≈${Math.max(0.5, hours * 0.15)} h)`,
      `3. ${FORMAT_STEP[choice.format]} (≈${Math.max(0.5, hours * 0.3)} h)`,
      `4. Editar, subtitular y revisar (≈${Math.max(0.5, hours * 0.3)} h)`,
    ].join("\n"),
    ownInput: "",
    approved: [],
    stage: "scripting",
  };
}

/** Four weeks of videos starting next Monday, spread inside each week. */
export function buildPackage(choice: NicheChoice, profile: ClientProfile, today: string): ChannelPackage {
  const videosPerWeek = videosPerWeekFor(profile, choice);
  const firstMonday = addDays(weekStart(today), 7);
  const days = videosPerWeek === 1 ? [2] : videosPerWeek === 2 ? [1, 4] : [0, 2, 4];
  const videos = Array.from({ length: Math.min(PLAN_LIMITS.videos, videosPerWeek * 4) }, (_, index) =>
    draftVideo(choice, profile, index, addDays(firstMonday, Math.floor(index / videosPerWeek) * 7 + days[index % videosPerWeek])),
  );
  const strategy = [
    `Canal: ${choice.name}`,
    `Para: ${choice.audience}`,
    `Promesa: ${choice.angle}`,
    `Pilares: ${choice.pillars.join(" · ")}`,
    `Cadencia: ${videosPerWeek} video(s) por semana (≈${videosPerWeek * choice.hoursPerVideo} h estimadas de ${profile.hoursPerWeek} h disponibles)`,
    `Presupuesto: ${profile.budget === "zero" ? "sin gasto: solo material propio y herramientas gratuitas" : "bajo: cualquier gasto se aprueba antes"}`,
    "Originalidad: cada video incluye tu experiencia, datos u opinión; no se publica un borrador de plantilla.",
  ].join("\n");
  return { createdAt: today, strategy, strategyApproved: false, calendarApproved: false, videosPerWeek, videos, adjustments: [] };
}

// ---------------------------------------------------------------------------------------------------------
// Editing and approval. Changing something that was approved takes the approval back.
// ---------------------------------------------------------------------------------------------------------

const mapVideo = (pack: ChannelPackage, id: string, change: (video: PlanVideo) => PlanVideo): ChannelPackage => ({
  ...pack,
  videos: pack.videos.map((video) => (video.id === id ? change(video) : video)),
});

export const setStrategy = (pack: ChannelPackage, strategy: string): ChannelPackage => ({ ...pack, strategy: strategy.slice(0, PLAN_LIMITS.text), strategyApproved: false });

export function editPart(pack: ChannelPackage, id: string, part: VideoPart, text: string): ChannelPackage {
  return mapVideo(pack, id, (video) => ({ ...video, [part]: text.slice(0, PLAN_LIMITS.text), approved: video.approved.filter((item) => item !== part) }));
}

export function setPlannedDate(pack: ChannelPackage, id: string, date: string): ChannelPackage {
  if (!isIsoDate(date)) return pack;
  return { ...mapVideo(pack, id, (video) => ({ ...video, plannedDate: date })), calendarApproved: false };
}

export const setOwnInput = (pack: ChannelPackage, id: string, ownInput: string): ChannelPackage =>
  mapVideo(pack, id, (video) => ({ ...video, ownInput: ownInput.slice(0, PLAN_LIMITS.text) }));

export function setApproval(pack: ChannelPackage, id: string, part: VideoPart, approved: boolean): ChannelPackage {
  return mapVideo(pack, id, (video) => {
    const others = video.approved.filter((item) => item !== part);
    return { ...video, approved: approved ? [...others, part] : others };
  });
}

export const approveVideo = (pack: ChannelPackage, id: string): ChannelPackage => mapVideo(pack, id, (video) => ({ ...video, approved: [...VIDEO_PARTS] }));

export const approveAll = (pack: ChannelPackage): ChannelPackage => ({
  ...pack,
  strategyApproved: true,
  calendarApproved: true,
  videos: pack.videos.map((video) => ({ ...video, approved: [...VIDEO_PARTS] })),
});

export const isVideoApproved = (video: PlanVideo): boolean => VIDEO_PARTS.every((part) => video.approved.includes(part));

export function approvalProgress(pack: ChannelPackage): { done: number; total: number } {
  const total = 2 + pack.videos.length * VIDEO_PARTS.length;
  const done = Number(pack.strategyApproved) + Number(pack.calendarApproved) + pack.videos.reduce((sum, video) => sum + video.approved.length, 0);
  return { done, total };
}

/** A video moves in production only once all its parts are approved; it cannot be "ready" without the creator's own input. */
export function advanceStage(pack: ChannelPackage, id: string): ChannelPackage {
  return mapVideo(pack, id, (video) => {
    const next = nextStage(video.stage);
    if (!next || !isVideoApproved(video) || (next === "ready" && video.ownInput.trim() === "")) return video;
    return { ...video, stage: next };
  });
}

// ---------------------------------------------------------------------------------------------------------
// Monetization criteria (official help page, read on the date below). No channel data exists here.
// ---------------------------------------------------------------------------------------------------------

export const MONETIZATION_CRITERIA = {
  checkedAt: "2026-11-27",
  source: "https://support.google.com/youtube/answer/72851",
  policySource: "https://support.google.com/youtube/answer/1311392",
  subscribers: 1000,
  watchHours: 4000,
  watchWindowMonths: 12,
  shortsViews: 10_000_000,
  shortsWindowDays: 90,
  /** The page announces changes to the program from this date: the numbers above must be checked again. */
  changesFrom: "2027-02-01",
} as const;

/** Invented channel numbers, only to show how progress and adjustments would look. */
export const SAMPLE_METRICS = { subscribers: 84, watchHours: 212, shortsViews: 0, averageViewPercent: 31, bestPillarIndex: 2 } as const;

export const share = (value: number, target: number): number => Math.min(100, Math.round((value / target) * 100));

/**
 * The adjustment of the demo: a fixed rule over the sample metrics (not learning). Videos still in scripting are reordered so
 * the best pillar goes first into the same dates; the ones that move lose the calendar approval.
 */
export function applyAdjustment(pack: ChannelPackage, bestPillar: string, today: string): ChannelPackage {
  const movable = pack.videos.filter((video) => video.stage === "scripting");
  const dates = movable.map((video) => video.plannedDate).sort();
  const ordered = [...movable].sort((a, b) => Number(b.pillar === bestPillar) - Number(a.pillar === bestPillar));
  const newDate = new Map(ordered.map((video, index) => [video.id, dates[index]]));
  const moved = movable.some((video) => newDate.get(video.id) !== video.plannedDate);
  if (!moved) return pack;
  return {
    ...pack,
    calendarApproved: false,
    videos: pack.videos.map((video) => ({ ...video, plannedDate: newDate.get(video.id) ?? video.plannedDate })).sort((a, b) => a.plannedDate.localeCompare(b.plannedDate)),
    adjustments: [`${today}: se adelantaron los videos de «${bestPillar}» (dato de ejemplo). El calendario vuelve a necesitar tu aprobación.`, ...pack.adjustments].slice(0, 10),
  };
}

// ---------------------------------------------------------------------------------------------------------
// Reading what the browser saved: anything that does not match the shape is rejected as a whole.
// ---------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number = PLAN_LIMITS.text): value is string => typeof value === "string" && value.length <= max;
const oneOf = <T>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);
const isPillars = (value: unknown) => Array.isArray(value) && value.length === 3 && value.every((item) => isText(item, PLAN_LIMITS.line));

function isProfile(value: unknown): boolean {
  return (
    isRecord(value) &&
    Array.isArray(value.interests) &&
    value.interests.every((item) => oneOf(INTERESTS, item)) &&
    oneOf(VOICES, value.voice) &&
    oneOf(WEEKLY_HOURS, value.hoursPerWeek) &&
    oneOf(REVENUE_PATHS, value.goal) &&
    oneOf(["zero", "low"], value.budget)
  );
}

function isChoice(value: unknown): boolean {
  return (
    isRecord(value) &&
    (value.opportunityId === null || isText(value.opportunityId, PLAN_LIMITS.line)) &&
    [value.name, value.angle, value.audience].every((item) => isText(item, PLAN_LIMITS.line)) &&
    isPillars(value.pillars) &&
    oneOf(FACELESS_FORMATS, value.format) &&
    typeof value.hoursPerVideo === "number" &&
    value.hoursPerVideo > 0
  );
}

function isVideo(value: unknown): boolean {
  return (
    isRecord(value) &&
    [value.id, value.pillar, value.ownInput, ...VIDEO_PARTS.map((part) => value[part])].every((item) => isText(item)) &&
    isIsoDate(value.plannedDate) &&
    Array.isArray(value.approved) &&
    value.approved.every((part) => oneOf(VIDEO_PARTS, part)) &&
    oneOf(PRODUCTION_STAGES, value.stage)
  );
}

function isPackage(value: unknown): boolean {
  return (
    isRecord(value) &&
    isIsoDate(value.createdAt) &&
    isText(value.strategy) &&
    typeof value.strategyApproved === "boolean" &&
    typeof value.calendarApproved === "boolean" &&
    typeof value.videosPerWeek === "number" &&
    Array.isArray(value.videos) &&
    value.videos.length <= PLAN_LIMITS.videos &&
    value.videos.every(isVideo) &&
    Array.isArray(value.adjustments) &&
    value.adjustments.every((item) => isText(item))
  );
}

export function parsePlanState(value: unknown): CreatorPlanState | null {
  if (!isRecord(value) || value.version !== 1 || typeof value.profileDone !== "boolean" || !isText(value.snapshotId, PLAN_LIMITS.line)) return null;
  if (!isProfile(value.profile)) return null;
  if (value.choice !== null && !isChoice(value.choice)) return null;
  if (value.package !== null && !isPackage(value.package)) return null;
  return value as CreatorPlanState;
}
