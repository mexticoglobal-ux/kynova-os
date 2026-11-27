// Pure logic of the guided creator plan. No React, no storage, no network, no model: ranking, the template package,
// approvals, progress and the rule-based adjustment. Every function returns a new value.

import { addDays, isIsoDate, nextStage, weekStart } from "./creator";
import { FACELESS_FORMATS, PRODUCTION_STAGES } from "./contracts/creator";
import {
  INTERESTS,
  PLAN_LIMITS,
  PRIORITIES,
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
  type Priority,
  type ResearchSnapshot,
  type VideoPart,
} from "./contracts/creator-plan";

// ---------------------------------------------------------------------------------------------------------
// Ranking. The fit with the client is computed from their answers; the market signals come from the snapshot.
// ---------------------------------------------------------------------------------------------------------

export type RankWeights = { fit: number; demand: number; competition: number; revenue: number };

/** Revenue only weighs in the order when the client chose to prioritize earning. */
export function rankWeights(priority: Priority | null): RankWeights {
  if (priority === "content") return { fit: 60, demand: 20, competition: 20, revenue: 0 };
  if (priority === "audience") return { fit: 35, demand: 40, competition: 25, revenue: 0 };
  if (priority === "monetize") return { fit: 40, demand: 20, competition: 15, revenue: 25 };
  return { fit: 45, demand: 30, competition: 25, revenue: 0 };
}

const LEVEL_SCORE: Record<Level, number> = { low: 0, medium: 0.5, high: 1 };

export type FitReason = { ok: boolean; text: string };
export type RankedOpportunity = { opportunity: Opportunity; score: number; fit: number; reasons: FitReason[] };

export function fitOf(profile: ClientProfile, opportunity: Opportunity): { fit: number; reasons: FitReason[] } {
  const interest = opportunity.interests.some((item) => profile.interests.includes(item));
  const hours = profile.hoursPerWeek;
  const time = hours === null ? null : opportunity.hoursPerVideo <= hours;
  // Without hours there is nothing to compare: the fit rests on the other answers instead of penalizing the omission.
  // The voice is not scored: every niche is adapted to it.
  const fit = time === null ? (interest ? 1 : 0) : (interest ? 0.65 : 0) + (time ? 0.35 : 0);
  return {
    fit,
    reasons: [
      { ok: interest, text: interest ? "Coincide con tus temas" : "No está entre tus temas" },
      ...(time === null ? [] : [{ ok: time, text: time ? `Un video semanal cabe en tus ${hours} h` : `Un video (≈${opportunity.hoursPerVideo} h) supera tus ${hours} h semanales` }]),
    ],
  };
}

export function rankOpportunities(profile: ClientProfile, snapshot: ResearchSnapshot): RankedOpportunity[] {
  const weights = rankWeights(profile.priority);
  return snapshot.opportunities
    .map((opportunity) => {
      const { fit, reasons } = fitOf(profile, opportunity);
      const score =
        fit * weights.fit +
        LEVEL_SCORE[opportunity.demand.level] * weights.demand +
        (1 - LEVEL_SCORE[opportunity.competition.level]) * weights.competition +
        LEVEL_SCORE[opportunity.revenue.level] * weights.revenue;
      return { opportunity, score: Math.round(score), fit: Math.round(fit * 100), reasons };
    })
    .sort((a, b) => b.score - a.score || a.opportunity.name.localeCompare(b.opportunity.name));
}

// ---------------------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------------------

export const DEFAULT_PROFILE: ClientProfile = { interests: [], voice: "synthetic", hoursPerWeek: null, priority: null, budget: "zero" };

export function emptyPlan(snapshotId: string): CreatorPlanState {
  return { version: 2, profile: { ...DEFAULT_PROFILE, interests: [] }, profileDone: false, snapshotId, choice: null, package: null };
}

export function choiceFrom(opportunity: Opportunity): NicheChoice {
  const { id, name, angle, audience, pillars, format, hoursPerVideo } = opportunity;
  return { opportunityId: id, name, angle, audience, pillars: [...pillars], format, hoursPerVideo, paths: [...opportunity.revenue.paths] };
}

export function customChoice(profile: ClientProfile): NicheChoice {
  return { opportunityId: null, name: "", angle: "", audience: "", pillars: ["", "", ""], format: "narratedStock", hoursPerVideo: Math.min(4, profile.hoursPerWeek ?? 4), paths: [] };
}

export const isChoiceComplete = (choice: NicheChoice): boolean =>
  [choice.name, choice.audience, choice.angle, ...choice.pillars].every((text) => text.trim() !== "");

/**
 * The cadence proposed when the client gives no hours. A fixed demo rule, not research: a light format (up to 3 estimated hours
 * per video) holds two a week; anything heavier starts with one.
 */
export const suggestedCadence = (choice: NicheChoice): number => (choice.hoursPerVideo <= 3 ? 2 : 1);

export const videosPerWeekFor = (profile: ClientProfile, choice: NicheChoice): number =>
  profile.hoursPerWeek === null ? suggestedCadence(choice) : Math.min(3, Math.max(1, Math.floor(profile.hoursPerWeek / choice.hoursPerVideo)));

// ---------------------------------------------------------------------------------------------------------
// Package. A TEMPLATE draft, not model output: it states no fact about the topic. What must be real is marked as pending NEX work,
// never handed to the client.
// ---------------------------------------------------------------------------------------------------------

const TITLE_PATTERNS = [
  (pillar: string) => `${pillar}: por dónde empezar`,
  (pillar: string) => `${pillar}: el error que conviene evitar`,
  (pillar: string) => `${pillar}: un ejemplo real paso a paso`,
  (pillar: string) => `${pillar}: lo que conviene saber antes`,
] as const;

// How each narration is written into the package. Synthetic voice and on-screen text are NEX work that does not exist yet; the
// client's own voice is optional and can be switched at any time, so none of the three is ever a task or a gate.
const NARRATION = {
  synthetic: { format: "con voz sintética", script: "NARRACIÓN: voz sintética (pendiente de NEX)", step: "NEX: voz sintética (pendiente)" },
  none: { format: "con texto en pantalla, sin voz", script: "NARRACIÓN: texto en pantalla, sin voz (pendiente de NEX)", step: "NEX: textos en pantalla (pendiente)" },
  own: { format: "con tu voz (opcional)", script: "NARRACIÓN: tu voz, opcional; puede cambiarse a voz sintética", step: "Narración con tu voz (opcional; puedes cambiar a voz sintética y nada se bloquea)" },
} as const;
const FORMAT_NAME = {
  narratedStock: "imágenes de archivo",
  screenRecording: "grabación de pantalla",
  slidesAnimation: "diapositivas o animación",
  ttsCompilation: "recopilación comentada",
} as const;
const FORMAT_STEP = {
  narratedStock: "NEX: imágenes con permiso de uso",
  screenRecording: "NEX: demostración en pantalla con datos de ejemplo",
  slidesAnimation: "NEX: diapositivas o animaciones propias",
  ttsCompilation: "NEX: material propio y revisión de licencias",
} as const;

function draftVideo(choice: NicheChoice, profile: ClientProfile, index: number, plannedDate: string): PlanVideo {
  const pillar = choice.pillars[index % 3];
  const title = TITLE_PATTERNS[Math.floor(index / 3) % TITLE_PATTERNS.length](pillar).slice(0, PLAN_LIMITS.name);
  return {
    id: `plan-video-${index + 1}`,
    pillar,
    plannedDate,
    idea: `Resolver una duda concreta sobre «${pillar.toLowerCase()}» para ${choice.audience.toLowerCase()}, con el enfoque: ${choice.angle.toLowerCase()}.`,
    title,
    description: `${title}. En este video del canal «${choice.name}» verás un caso concreto y qué hacer después.\n\nCapítulos: [NEX · pendiente]\nFuentes: [NEX · pendiente: aún no se investigó]`,
    script: [
      NARRATION[profile.voice].script,
      `GANCHO (0:00–0:15)\nSi ${pillar.toLowerCase()} te está costando, en este video vas a ver [NEX · pendiente: el resultado que se demostrará].`,
      `DESARROLLO\n1. El problema, con un caso real: [NEX · pendiente: caso investigado y su fuente].\n2. Cómo resolverlo en tres pasos: [NEX · pendiente: análisis y demostración].\n3. Cuándo esto no funciona: [NEX · pendiente: límites verificados].`,
      `CIERRE\n¿Qué caso quieres ver resuelto? Déjalo en los comentarios. El siguiente video trata de ${choice.pillars[(index + 1) % 3].toLowerCase()}.`,
    ].join("\n\n"),
    thumbnail: `Texto grande (máx. 4 palabras): «${pillar}». Imagen propia que muestre el antes y el después. Alto contraste, sin rostros.`,
    production: [
      "1. NEX: investigación, fuentes y análisis",
      "2. NEX: revisión factual",
      `3. ${NARRATION[profile.voice].step}`,
      `4. ${FORMAT_STEP[choice.format]}`,
      "5. NEX: edición y subtítulos",
      "Nada de lo marcado como NEX está disponible en esta demostración.",
    ].join("\n"),
    personalNote: "",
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
    `Formato: ${FORMAT_NAME[choice.format]} ${NARRATION[profile.voice].format}.`,
    profile.hoursPerWeek === null
      ? `Cadencia sugerida: ${videosPerWeek} video(s) por semana, por una regla de demostración según el esfuerzo estimado del nicho (no indicaste horas).`
      : `Cadencia: ${videosPerWeek} video(s) por semana (≈${videosPerWeek * choice.hoursPerVideo} h estimadas de ${profile.hoursPerWeek} h disponibles)`,
    `Presupuesto: ${profile.budget === "zero" ? "sin gasto: solo material propio y herramientas gratuitas" : "bajo: cualquier gasto se aprueba antes"}`,
    "Originalidad: la aporta NEX con investigación, fuentes, análisis, demostraciones y revisión factual (pendiente: en esta demo no se hace). Tu experiencia u opinión es opcional.",
    profile.priority === "monetize" ? "Monetización: la priorizaste; NEX propone vías en Progreso, sin cifras ni garantías." : "Monetización: opcional; no condiciona este plan.",
  ].join("\n");
  return { createdAt: today, strategy, strategyApproved: false, calendarApproved: false, videosPerWeek, voice: profile.voice, videos, adjustments: [] };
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

/** Optional and outside the approvals: writing or leaving it empty changes nothing else. */
export const setPersonalNote = (pack: ChannelPackage, id: string, personalNote: string): ChannelPackage =>
  mapVideo(pack, id, (video) => ({ ...video, personalNote: personalNote.slice(0, PLAN_LIMITS.text) }));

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

/** A video moves through the stages once all its parts are approved. In the demo a stage is only a mark: nothing is produced or verified. */
export function advanceStage(pack: ChannelPackage, id: string): ChannelPackage {
  return mapVideo(pack, id, (video) => {
    const next = nextStage(video.stage);
    if (!next || !isVideoApproved(video)) return video;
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
    (value.hoursPerWeek === null || oneOf(WEEKLY_HOURS, value.hoursPerWeek)) &&
    (value.priority === null || oneOf(PRIORITIES, value.priority)) &&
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
    Array.isArray(value.paths) &&
    value.paths.every((path) => oneOf(REVENUE_PATHS, path)) &&
    typeof value.hoursPerVideo === "number" &&
    value.hoursPerVideo > 0
  );
}

function isVideo(value: unknown): boolean {
  return (
    isRecord(value) &&
    [value.id, value.pillar, value.personalNote, ...VIDEO_PARTS.map((part) => value[part])].every((item) => isText(item)) &&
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
    oneOf(VOICES, value.voice) &&
    Array.isArray(value.videos) &&
    value.videos.length <= PLAN_LIMITS.videos &&
    value.videos.every(isVideo) &&
    Array.isArray(value.adjustments) &&
    value.adjustments.every((item) => isText(item))
  );
}

export function parsePlanState(value: unknown): CreatorPlanState | null {
  if (!isRecord(value) || value.version !== 2 || typeof value.profileDone !== "boolean" || !isText(value.snapshotId, PLAN_LIMITS.line)) return null;
  if (!isProfile(value.profile)) return null;
  // A package saved before it recorded its narration takes the one in the profile, so the saved plan is not lost.
  if (isRecord(value.package) && value.package.voice === undefined) value.package.voice = (value.profile as ClientProfile).voice;
  if (value.choice !== null && !isChoice(value.choice)) return null;
  if (value.package !== null && !isPackage(value.package)) return null;
  return value as CreatorPlanState;
}
