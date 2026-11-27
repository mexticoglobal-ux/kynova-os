// Guided creator plan (Marketing): the path from "what I want" to an approved channel package and its progress.
// Today it lives only in the browser and its market data is a DEMO sample. The shapes below are also the boundary a real
// research service and a real NEX writer would have to fill: a real source returns a `ResearchSnapshot` with `kind: "live"`.

import type { FacelessFormat, ProductionStage } from "./creator";

export const INTERESTS = ["technology", "business", "productivity", "finance", "history", "science", "food"] as const;
export type Interest = (typeof INTERESTS)[number];

export const VOICES = ["own", "synthetic", "none"] as const;
export type Voice = (typeof VOICES)[number];

export const REVENUE_PATHS = ["ads", "affiliates", "services", "products"] as const;
export type RevenuePath = (typeof REVENUE_PATHS)[number];

export const WEEKLY_HOURS = [3, 6, 10] as const;
export type WeeklyHours = (typeof WEEKLY_HOURS)[number];

export type ClientProfile = {
  interests: Interest[];
  voice: Voice;
  hoursPerWeek: WeeklyHours;
  goal: RevenuePath;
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
  voices: Voice[];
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
  /** What only the creator can add: experience, data, opinion. Required before publishing, never written for them. */
  ownInput: string;
  approved: VideoPart[];
  stage: ProductionStage;
};

export type ChannelPackage = {
  createdAt: string;
  strategy: string;
  strategyApproved: boolean;
  calendarApproved: boolean;
  videosPerWeek: number;
  videos: PlanVideo[];
  /** Plain history of the adjustments applied to the plan. */
  adjustments: string[];
};

export type CreatorPlanState = {
  version: 1;
  profile: ClientProfile;
  profileDone: boolean;
  snapshotId: string;
  choice: NicheChoice | null;
  package: ChannelPackage | null;
};

export const PLAN_LIMITS = { name: 120, line: 300, text: 4000, videos: 12 } as const;
