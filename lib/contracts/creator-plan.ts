// Guided creator plan (Marketing): recommendation → package → approval and execution request. Browser only.
// There is NO market research, no model and no production behind it. Nothing here carries evidence, scores or metrics.

import type { FacelessFormat } from "./creator";

export const INTERESTS = [
  "technology",
  "business",
  "productivity",
  "finance",
  "history",
  "science",
  "food",
] as const;
export type Interest = (typeof INTERESTS)[number];

// A faceless channel starts with a synthetic voice. Every niche works with it or with on-screen text; the client's own voice
// is only an optional alternative.
export const VOICES = ["synthetic", "own", "none"] as const;
export type Voice = (typeof VOICES)[number];

// What the client wants first. Optional, and so is monetization.
export const PRIORITIES = ["content", "audience", "monetize"] as const;
export type Priority = (typeof PRIORITIES)[number];

// Ways a channel MAY earn. Nothing assumes the client sells a product or a service of their own.
export const REVENUE_PATHS = ["ads", "sponsorships", "affiliates", "referrals"] as const;
export type RevenuePath = (typeof REVENUE_PATHS)[number];

// The work NEX would have to do to produce a video. None of it exists in the demo.
export const NEX_JOBS = [
  "research",
  "factCheck",
  "narration",
  "video",
  "thumbnail",
  "editing",
] as const;
export type NexJob = (typeof NEX_JOBS)[number];

export const WEEKLY_HOURS = [3, 6, 10] as const;
export type WeeklyHours = (typeof WEEKLY_HOURS)[number];

/** Everything here is optional: the defaults are enough to get a recommendation and a package. */
export type ClientProfile = {
  interests: Interest[];
  voice: Voice;
  hoursPerWeek: WeeklyHours | null;
  priority: Priority | null;
};

/** A starting idea written by hand for the demo. It is not the result of any research. */
export type Niche = {
  id: string;
  name: string;
  angle: string;
  audience: string;
  interests: Interest[];
  format: FacelessFormat;
  /** An assumption used only to suggest a cadence; not a measurement. */
  hoursPerVideo: number;
  sensitive: boolean;
  /** Three themes the channel would rotate through. */
  pillars: [string, string, string];
  paths: RevenuePath[];
  cautions: string[];
};

export type NicheChoice = {
  /** The suggestion it started from, or null for a niche the client proposed. */
  nicheId: string | null;
  name: string;
  angle: string;
  audience: string;
  pillars: [string, string, string];
  format: FacelessFormat;
  hoursPerVideo: number;
};

// The parts of a video the client can approve one by one.
export const VIDEO_PARTS = [
  "idea",
  "title",
  "description",
  "script",
  "thumbnail",
  "production",
] as const;
export type VideoPart = (typeof VIDEO_PARTS)[number];

export type PlanVideo = {
  id: string;
  pillar: string;
  plannedDate: string;
  idea: string;
  title: string;
  description: string;
  script: string;
  thumbnail: string;
  production: string;
  /** Optional personalization. Never required for anything. */
  personalNote: string;
  approved: VideoPart[];
};

export type ChannelPackage = {
  createdAt: string;
  strategy: string;
  strategyApproved: boolean;
  calendarApproved: boolean;
  videosPerWeek: number;
  /** The narration the package was adapted to. */
  voice: Voice;
  videos: PlanVideo[];
  /** The day the client asked to execute it, or null. A request is only recorded: nothing runs. */
  requestedAt: string | null;
};

export type CreatorPlanState = {
  version: 3;
  profile: ClientProfile;
  choice: NicheChoice | null;
  package: ChannelPackage | null;
};

export const PLAN_LIMITS = { line: 300, text: 4000, videos: 12 } as const;
