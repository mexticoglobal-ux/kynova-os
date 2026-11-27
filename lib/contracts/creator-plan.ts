// Guided creator plan (Marketing): the path from "what I want" to an approved channel package and its progress.
// Today it lives only in the browser and its market data is a DEMO sample. The shapes below are also the boundary a real
// research service and a real NEX writer would have to fill: a real source returns a `ResearchSnapshot` with `kind: "live"`.

import type { FacelessFormat, ProductionStage } from "./creator";

export const INTERESTS = ["technology", "business", "productivity", "finance", "history", "science", "food"] as const;
export type Interest = (typeof INTERESTS)[number];

// A faceless channel starts with a synthetic voice. EVERY niche works with a synthetic voice or with on-screen text: the format is
// adapted to the choice, which never changes the ranking. The client's own voice is only an optional alternative.
export const VOICES = ["synthetic", "own", "none"] as const;
export type Voice = (typeof VOICES)[number];

// What the client wants first. A channel is not necessarily about selling: it is optional, and so is monetization.
export const PRIORITIES = ["content", "audience", "monetize"] as const;
export type Priority = (typeof PRIORITIES)[number];

// Ways a channel MAY earn, recommended per niche after the fact, never asked as a condition. Affiliates and referrals promote
// third parties; "own" applies only when the client has (or decides to create) a product or service of their own.
export const REVENUE_PATHS = ["ads", "sponsorships", "affiliates", "own", "referrals"] as const;
export type RevenuePath = (typeof REVENUE_PATHS)[number];

// The work that makes a video original. It is NEX's job, not the client's. In the demo none of it is available.
export const NEX_TASKS = ["research", "sources", "analysis", "demonstration", "factCheck"] as const;
export type NexTask = (typeof NEX_TASKS)[number];

export const WEEKLY_HOURS = [3, 6, 10] as const;
export type WeeklyHours = (typeof WEEKLY_HOURS)[number];

export type ClientProfile = {
  interests: Interest[];
  voice: Voice;
  /** Optional: null means the client did not say, and a cadence is suggested from the niche. */
  hoursPerWeek: WeeklyHours | null;
  /** Optional: null means the client has not chosen one. */
  priority: Priority | null;
  budget: "zero" | "low";
};

export type Level = "low" | "medium" | "high";

/** One observed signal. `isEstimate` is true for anything that is not a direct measurement; the demo sample is never a measurement. */
export type Signal = {
  level: Level;
  evidence: string;
  /** What a real source would have to provide to back this signal. */
  neededSource: string;
  isEstimate: boolean;
};

export type Opportunity = {
  id: string;
  name: string;
  angle: string;
  audience: string;
  interests: Interest[];
  format: FacelessFormat;
  /** Estimated hours of work per video. An estimate, not a measurement. */
  hoursPerVideo: number;
  demand: Signal;
  competition: Signal;
  revenue: Signal & { paths: RevenuePath[] };
  /** Three themes the channel would rotate through. */
  pillars: [string, string, string];
  risks: string[];
};

export type ResearchSnapshot = {
  kind: "demo" | "live";
  id: string;
  label: string;
  /** YYYY-MM-DD. In a demo sample it is the date of the sample, not of a measurement. */
  capturedAt: string;
  opportunities: Opportunity[];
};

export type NicheChoice = {
  /** The recommendation it started from, or null for a niche the client proposed. */
  opportunityId: string | null;
  name: string;
  angle: string;
  audience: string;
  pillars: [string, string, string];
  format: FacelessFormat;
  hoursPerVideo: number;
  /** Revenue paths the research suggests for it; empty for a niche nobody researched. */
  paths: RevenuePath[];
};

// The parts of a video the client approves one by one.
export const VIDEO_PARTS = ["idea", "title", "description", "script", "thumbnail", "production"] as const;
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
  /** Optional personalization: an experience or opinion of the client. Never required for anything. */
  personalNote: string;
  approved: VideoPart[];
  stage: ProductionStage;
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
  /** Plain history of the adjustments applied to the plan. */
  adjustments: string[];
};

export type CreatorPlanState = {
  version: 2;
  profile: ClientProfile;
  profileDone: boolean;
  snapshotId: string;
  choice: NicheChoice | null;
  package: ChannelPackage | null;
};

export const PLAN_LIMITS = { name: 120, line: 300, text: 4000, videos: 12 } as const;
