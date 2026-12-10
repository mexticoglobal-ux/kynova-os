// Pure logic of the guided creator plan. No React, no storage, no network, no model: the rule that suggests a niche, the template
// package, approvals and the recorded execution request. Every function returns a new value.

import { addDays, isIsoDate, weekStart } from "./creator";
import { FACELESS_FORMATS } from "./contracts/creator";
import {
  INTERESTS,
  PLAN_LIMITS,
  PRIORITIES,
  VIDEO_PARTS,
  VOICES,
  WEEKLY_HOURS,
  type ChannelPackage,
  type ClientProfile,
  type CreatorPlanState,
  type Niche,
  type NicheChoice,
  type PlanVideo,
  type VideoPart,
} from "./contracts/creator-plan";

// ---------------------------------------------------------------------------------------------------------
// Suggestion. A fixed rule over the optional answers: no research, so no score and no market claim.
// ---------------------------------------------------------------------------------------------------------

export type Suggestion = { niche: Niche; reasons: string[] };

const matches = (profile: ClientProfile, niche: Niche) =>
  niche.interests.some((item) => profile.interests.includes(item));
const fits = (profile: ClientProfile, niche: Niche) =>
  profile.hoursPerWeek === null || niche.hoursPerVideo <= profile.hoursPerWeek;

/** Order: your topics, then what fits your hours, then non-sensitive topics, then the lighter format. The voice never counts. */
export function suggestNiches(profile: ClientProfile, niches: readonly Niche[]): Suggestion[] {
  return [...niches]
    .sort(
      (a, b) =>
        Number(matches(profile, b)) - Number(matches(profile, a)) ||
        Number(fits(profile, b)) - Number(fits(profile, a)) ||
        Number(a.sensitive) - Number(b.sensitive) ||
        a.hoursPerVideo - b.hoursPerVideo ||
        a.name.localeCompare(b.name),
    )
    .map((niche) => {
      const reasons: string[] = [];
      if (matches(profile, niche)) reasons.push("Coincide con tus temas");
      if (profile.hoursPerWeek !== null)
        reasons.push(
          fits(profile, niche)
            ? `Cabe en tus ${profile.hoursPerWeek} h semanales`
            : `Supera tus ${profile.hoursPerWeek} h semanales`,
        );
      reasons.push(`Esfuerzo supuesto: ≈${niche.hoursPerVideo} h por video`);
      reasons.push(niche.sensitive ? "Tema sensible" : "Sin tema sensible");
      return { niche, reasons };
    });
}

// ---------------------------------------------------------------------------------------------------------
// State and choice
// ---------------------------------------------------------------------------------------------------------

export function emptyPlan(): CreatorPlanState {
  return {
    version: 3,
    profile: { interests: [], voice: "synthetic", hoursPerWeek: null, priority: null },
    choice: null,
    package: null,
  };
}

export function choiceFrom(niche: Niche): NicheChoice {
  const { id, name, angle, audience, pillars, format, hoursPerVideo } = niche;
  return { nicheId: id, name, angle, audience, pillars: [...pillars], format, hoursPerVideo };
}

export const OWN_CHOICE: NicheChoice = {
  nicheId: null,
  name: "",
  angle: "",
  audience: "",
  pillars: ["", "", ""],
  format: "narratedStock",
  hoursPerVideo: 4,
};

/** Only the name is needed: whatever is left empty gets a neutral default, so nothing has to be written by hand. */
export function completeChoice(choice: NicheChoice): NicheChoice {
  const name = choice.name.trim();
  return {
    ...choice,
    name,
    angle: choice.angle.trim() || "Explicaciones claras con ejemplos",
    audience: choice.audience.trim() || `Personas interesadas en ${name.toLowerCase()}`,
    pillars: [
      choice.pillars[0].trim() || "Lo básico",
      choice.pillars[1].trim() || "Errores frecuentes",
      choice.pillars[2].trim() || "Casos paso a paso",
    ],
  };
}

/** Without hours, a light format (up to 3 assumed hours per video) gets two a week and anything heavier one. A demo rule. */
export function videosPerWeekFor(profile: ClientProfile, choice: NicheChoice): number {
  if (profile.hoursPerWeek === null) return choice.hoursPerVideo <= 3 ? 2 : 1;
  return Math.min(3, Math.max(1, Math.floor(profile.hoursPerWeek / choice.hoursPerVideo)));
}

// ---------------------------------------------------------------------------------------------------------
// Package. A TEMPLATE draft, not model output: it states no fact about the topic. What must be real is marked as pending NEX work.
// ---------------------------------------------------------------------------------------------------------

export const NARRATION = {
  synthetic: {
    format: "con voz sintética",
    script: "NARRACIÓN: voz sintética (pendiente de NEX)",
    step: "NEX: voz sintética (pendiente)",
  },
  none: {
    format: "con texto en pantalla, sin voz",
    script: "NARRACIÓN: texto en pantalla, sin voz (pendiente de NEX)",
    step: "NEX: textos en pantalla (pendiente)",
  },
  own: {
    format: "con tu voz (opcional)",
    script: "NARRACIÓN: tu voz, opcional; puede cambiarse a voz sintética",
    step: "Narración con tu voz (opcional; puedes cambiar a voz sintética y nada se bloquea)",
  },
} as const;

export const FORMAT_NAME = {
  narratedStock: "Imágenes de archivo",
  screenRecording: "Grabación de pantalla",
  slidesAnimation: "Diapositivas o animación",
  ttsCompilation: "Recopilación comentada",
} as const;

const TITLE_PATTERNS = [
  (pillar: string) => `${pillar}: por dónde empezar`,
  (pillar: string) => `${pillar}: el error que conviene evitar`,
  (pillar: string) => `${pillar}: un caso paso a paso`,
  (pillar: string) => `${pillar}: lo que conviene saber antes`,
] as const;

function draftVideo(
  choice: NicheChoice,
  profile: ClientProfile,
  index: number,
  plannedDate: string,
): PlanVideo {
  const pillar = choice.pillars[index % 3];
  const title = TITLE_PATTERNS[Math.floor(index / 3) % TITLE_PATTERNS.length](pillar).slice(
    0,
    PLAN_LIMITS.line,
  );
  return {
    id: `plan-video-${index + 1}`,
    pillar,
    plannedDate,
    idea: `Resolver una duda concreta sobre «${pillar.toLowerCase()}» para ${choice.audience.toLowerCase()}, con el enfoque: ${choice.angle.toLowerCase()}.`,
    title,
    description: `${title}. Un video del canal «${choice.name}».\n\nCapítulos: [NEX · pendiente]\nFuentes: [NEX · pendiente: no se ha investigado]`,
    script: [
      NARRATION[profile.voice].script,
      `GANCHO (0:00–0:15)\nSi ${pillar.toLowerCase()} te está costando, en este video vas a ver [NEX · pendiente: el resultado que se demostrará].`,
      "DESARROLLO\n1. El problema: [NEX · pendiente: caso investigado y su fuente].\n2. Cómo resolverlo: [NEX · pendiente: análisis y demostración].\n3. Cuándo no funciona: [NEX · pendiente: límites verificados].",
      "CIERRE\n¿Qué caso quieres ver resuelto? Déjalo en los comentarios.",
    ].join("\n\n"),
    thumbnail: `Texto grande (máx. 4 palabras): «${pillar}». Imagen que muestre el antes y el después. Alto contraste, sin rostros.`,
    production: [
      "1. NEX: investigación y fuentes",
      "2. NEX: revisión factual",
      `3. ${NARRATION[profile.voice].step}`,
      `4. NEX: video (${FORMAT_NAME[choice.format].toLowerCase()})`,
      "5. NEX: miniatura, edición y subtítulos",
    ].join("\n"),
    personalNote: "",
    approved: [],
  };
}

/** Four weeks of videos starting next Monday, spread inside each week. */
export function buildPackage(
  choice: NicheChoice,
  profile: ClientProfile,
  today: string,
): ChannelPackage {
  const videosPerWeek = videosPerWeekFor(profile, choice);
  const firstMonday = addDays(weekStart(today), 7);
  const days = videosPerWeek === 1 ? [2] : videosPerWeek === 2 ? [1, 4] : [0, 2, 4];
  const videos = Array.from(
    { length: Math.min(PLAN_LIMITS.videos, videosPerWeek * 4) },
    (_, index) =>
      draftVideo(
        choice,
        profile,
        index,
        addDays(firstMonday, Math.floor(index / videosPerWeek) * 7 + days[index % videosPerWeek]),
      ),
  );
  const strategy = [
    `Canal: ${choice.name}`,
    `Para: ${choice.audience}`,
    `Enfoque: ${choice.angle}`,
    `Pilares: ${choice.pillars.join(" · ")}`,
    `Formato: ${FORMAT_NAME[choice.format].toLowerCase()} ${NARRATION[profile.voice].format}.`,
    `Cadencia: ${videosPerWeek} video(s) por semana (${profile.hoursPerWeek === null ? "sugerida por una regla de demostración; no indicaste horas" : `según tus ${profile.hoursPerWeek} h semanales y un esfuerzo supuesto`}).`,
    "Gasto: ninguno; cualquier gasto se aprobará antes.",
    profile.priority === "monetize"
      ? "Monetización: la priorizaste; las vías posibles están en Ejecución, sin cifras ni garantías."
      : "Monetización: opcional; no condiciona este plan.",
  ].join("\n");
  return {
    createdAt: today,
    strategy,
    strategyApproved: false,
    calendarApproved: false,
    videosPerWeek,
    voice: profile.voice,
    videos,
    requestedAt: null,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Editing, approval and execution request. Changing something that was approved takes the approval back.
// ---------------------------------------------------------------------------------------------------------

const mapVideo = (
  pack: ChannelPackage,
  id: string,
  change: (video: PlanVideo) => PlanVideo,
): ChannelPackage => ({
  ...pack,
  videos: pack.videos.map((video) => (video.id === id ? change(video) : video)),
});

export const setStrategy = (pack: ChannelPackage, strategy: string): ChannelPackage => ({
  ...pack,
  strategy: strategy.slice(0, PLAN_LIMITS.text),
  strategyApproved: false,
});

export const editPart = (
  pack: ChannelPackage,
  id: string,
  part: VideoPart,
  text: string,
): ChannelPackage =>
  mapVideo(pack, id, (video) => ({
    ...video,
    [part]: text.slice(0, PLAN_LIMITS.text),
    approved: video.approved.filter((item) => item !== part),
  }));

export function setPlannedDate(pack: ChannelPackage, id: string, date: string): ChannelPackage {
  if (!isIsoDate(date)) return pack;
  return {
    ...mapVideo(pack, id, (video) => ({ ...video, plannedDate: date })),
    calendarApproved: false,
  };
}

export const setPersonalNote = (
  pack: ChannelPackage,
  id: string,
  personalNote: string,
): ChannelPackage =>
  mapVideo(pack, id, (video) => ({
    ...video,
    personalNote: personalNote.slice(0, PLAN_LIMITS.text),
  }));

export const setApproval = (
  pack: ChannelPackage,
  id: string,
  part: VideoPart,
  approved: boolean,
): ChannelPackage =>
  mapVideo(pack, id, (video) => {
    const others = video.approved.filter((item) => item !== part);
    return { ...video, approved: approved ? [...others, part] : others };
  });

export const approveAll = (pack: ChannelPackage): ChannelPackage => ({
  ...pack,
  strategyApproved: true,
  calendarApproved: true,
  videos: pack.videos.map((video) => ({ ...video, approved: [...VIDEO_PARTS] })),
});

/** The single action of the client: approve everything and record that they asked to execute it. Nothing runs. */
export const approveAndRequest = (pack: ChannelPackage, today: string): ChannelPackage => ({
  ...approveAll(pack),
  requestedAt: today,
});

export const isVideoApproved = (video: PlanVideo): boolean =>
  VIDEO_PARTS.every((part) => video.approved.includes(part));

export function approvalProgress(pack: ChannelPackage): { done: number; total: number } {
  const total = 2 + pack.videos.length * VIDEO_PARTS.length;
  const done =
    Number(pack.strategyApproved) +
    Number(pack.calendarApproved) +
    pack.videos.reduce((sum, video) => sum + video.approved.length, 0);
  return { done, total };
}

// ---------------------------------------------------------------------------------------------------------
// Monetization criteria (official help page, read on the date below). No channel data exists here.
// ---------------------------------------------------------------------------------------------------------

export const MONETIZATION_CRITERIA = {
  checkedAt: "2026-11-27",
  source: "https://support.google.com/youtube/answer/72851",
  subscribers: 1000,
  watchHours: 4000,
  watchWindowMonths: 12,
  shortsViews: 10_000_000,
  shortsWindowDays: 90,
  /** The page announces changes to the program from this date: the numbers above must be checked again. */
  changesFrom: "2027-02-01",
} as const;

// ---------------------------------------------------------------------------------------------------------
// Reading what the browser saved: anything that does not match the shape is rejected as a whole.
// ---------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number = PLAN_LIMITS.text): value is string =>
  typeof value === "string" && value.length <= max;
const oneOf = <T>(list: readonly T[], value: unknown): value is T =>
  (list as readonly unknown[]).includes(value);

const isProfile = (value: unknown) =>
  isRecord(value) &&
  Array.isArray(value.interests) &&
  value.interests.every((item) => oneOf(INTERESTS, item)) &&
  oneOf(VOICES, value.voice) &&
  (value.hoursPerWeek === null || oneOf(WEEKLY_HOURS, value.hoursPerWeek)) &&
  (value.priority === null || oneOf(PRIORITIES, value.priority));

const isChoice = (value: unknown) =>
  isRecord(value) &&
  (value.nicheId === null || isText(value.nicheId, PLAN_LIMITS.line)) &&
  [value.name, value.angle, value.audience].every((item) => isText(item)) &&
  Array.isArray(value.pillars) &&
  value.pillars.length === 3 &&
  value.pillars.every((item) => isText(item)) &&
  oneOf(FACELESS_FORMATS, value.format) &&
  typeof value.hoursPerVideo === "number" &&
  value.hoursPerVideo > 0;

const isVideo = (value: unknown) =>
  isRecord(value) &&
  [value.id, value.pillar, value.personalNote, ...VIDEO_PARTS.map((part) => value[part])].every(
    (item) => isText(item),
  ) &&
  isIsoDate(value.plannedDate) &&
  Array.isArray(value.approved) &&
  value.approved.every((part) => oneOf(VIDEO_PARTS, part));

const isPackage = (value: unknown) =>
  isRecord(value) &&
  isIsoDate(value.createdAt) &&
  isText(value.strategy) &&
  typeof value.strategyApproved === "boolean" &&
  typeof value.calendarApproved === "boolean" &&
  typeof value.videosPerWeek === "number" &&
  oneOf(VOICES, value.voice) &&
  (value.requestedAt === null || isIsoDate(value.requestedAt)) &&
  Array.isArray(value.videos) &&
  value.videos.length <= PLAN_LIMITS.videos &&
  value.videos.every(isVideo);

export function parsePlanState(value: unknown): CreatorPlanState | null {
  if (!isRecord(value) || value.version !== 3 || !isProfile(value.profile)) return null;
  if (value.choice !== null && !isChoice(value.choice)) return null;
  if (value.package !== null && !isPackage(value.package)) return null;
  return value as CreatorPlanState;
}
