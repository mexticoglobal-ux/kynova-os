// Contract of the creator execution (Marketing, ADR-0039): the server task created when a channel package is approved, and the shape of
// the one thing a worker could generate later (a script per video, through lib/ai/). Shared by the screen, the route and lib/db.

import { isUuid } from "@/lib/contracts/tenancy";

// ---------------------------------------------------------------------------------------------------------
// The server task. The database is the source of truth; the browser's approval record is NOT a task.
// ---------------------------------------------------------------------------------------------------------

export const TASK_STATUSES = [
  "blocked",
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type GeneratedScript = { hook: string; development: string; closing: string };
export type CreatorExecutionResult = { scripts: Record<string, GeneratedScript> };

export type ExecutionTaskDto = {
  id: string;
  status: TaskStatus;
  /** why it is in that status, as a code; "no_worker" for a task nothing can process */ statusReason:
    string | null;
  /** SHA-256 of the approved content, computed by the database: the idempotency key within a company */ contentHash: string;
  /** Validated NEX drafts saved by the server, keyed by the approved video id. */ result: CreatorExecutionResult | null;
  approvedAt: string;
  createdAt: string;
  updatedAt: string;
};

export const EXECUTION_LIMITS = { line: 300, text: 4_000, videos: 12 } as const;

const VIDEO_TEXT = [
  "pillar",
  "idea",
  "title",
  "description",
  "script",
  "thumbnail",
  "production",
] as const;
const isPlannedVideoId = (value: unknown): value is string =>
  typeof value === "string" && /^plan-video-(?:[1-9]|1[0-2])$/.test(value);
export type ExecutionVideo = { id: string; plannedDate: string; personalNote: string } & Record<
  (typeof VIDEO_TEXT)[number],
  string
>;
export type Narration = "synthetic" | "own" | "none";
/** The approved content, and nothing else: no approval marks, no dates of the request. */
export type ExecutionPayload = {
  channel: string;
  audience: string;
  angle: string;
  pillars: string[];
  format: string;
  narration: Narration;
  strategy: string;
  videos: ExecutionVideo[];
};
/** `approval: "package"` is the explicit approval of everything in `package` by the person who sends it. */
export type ExecutionRequest = { tenantId: string; approval: "package"; package: ExecutionPayload };
export type CreatorScriptRunRequest = { tenantId: string; videoId: string };

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const hasOnly = (value: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(value).every((key) => keys.includes(key));
const text = (value: unknown, max: number, allowEmpty = false): string | null => {
  if (typeof value !== "string") return null;
  const clean = value.replace(CONTROL, "").replace(/\r\n/g, "\n").trim();
  return (clean === "" && !allowEmpty) || clean.length > max ? null : clean;
};

function parseVideo(value: unknown): ExecutionVideo | null {
  if (!isRecord(value) || !hasOnly(value, ["id", "plannedDate", "personalNote", ...VIDEO_TEXT]))
    return null;
  const { id, plannedDate } = value;
  const personalNote = text(value.personalNote, EXECUTION_LIMITS.text, true);
  if (
    !isPlannedVideoId(id) ||
    typeof plannedDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(plannedDate) ||
    personalNote === null
  )
    return null;
  const parts = VIDEO_TEXT.map((key) => [key, text(value[key], EXECUTION_LIMITS.text)] as const);
  if (parts.some(([, part]) => part === null)) return null;
  return {
    id,
    plannedDate,
    personalNote,
    ...(Object.fromEntries(parts) as Record<(typeof VIDEO_TEXT)[number], string>),
  };
}

/** The body that asks for a task, or null. Extra keys are refused. */
export function parseExecutionRequest(value: unknown): ExecutionRequest | null {
  if (
    !isRecord(value) ||
    !hasOnly(value, ["tenantId", "approval", "package"]) ||
    !isUuid(value.tenantId) ||
    value.approval !== "package"
  )
    return null;
  const body = value.package;
  if (
    !isRecord(body) ||
    !hasOnly(body, [
      "channel",
      "audience",
      "angle",
      "pillars",
      "format",
      "narration",
      "strategy",
      "videos",
    ])
  )
    return null;
  const channel = text(body.channel, EXECUTION_LIMITS.line);
  const audience = text(body.audience, EXECUTION_LIMITS.text);
  const angle = text(body.angle, EXECUTION_LIMITS.text);
  const format = text(body.format, 40);
  const strategy = text(body.strategy, EXECUTION_LIMITS.text);
  const { narration } = body;
  const pillars =
    Array.isArray(body.pillars) && body.pillars.length === 3
      ? body.pillars.map((pillar) => text(pillar, EXECUTION_LIMITS.line))
      : null;
  const videos =
    Array.isArray(body.videos) &&
    body.videos.length >= 1 &&
    body.videos.length <= EXECUTION_LIMITS.videos
      ? body.videos.map(parseVideo)
      : null;
  if (
    !channel ||
    !audience ||
    !angle ||
    !format ||
    !strategy ||
    !pillars ||
    !videos ||
    pillars.some((pillar) => pillar === null) ||
    videos.some((video) => video === null)
  )
    return null;
  if (narration !== "synthetic" && narration !== "own" && narration !== "none") return null;
  return {
    tenantId: value.tenantId,
    approval: "package",
    package: {
      channel,
      audience,
      angle,
      pillars: pillars as string[],
      format,
      narration,
      strategy,
      videos: videos as ExecutionVideo[],
    },
  };
}

/** A request to generate one script from a previously approved server task. */
export function parseCreatorScriptRunRequest(value: unknown): CreatorScriptRunRequest | null {
  if (
    !isRecord(value) ||
    !hasOnly(value, ["tenantId", "videoId"]) ||
    !isUuid(value.tenantId) ||
    !isPlannedVideoId(value.videoId)
  )
    return null;
  return { tenantId: value.tenantId, videoId: value.videoId };
}

function parseResult(value: unknown): CreatorExecutionResult | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value) || !hasOnly(value, ["scripts"]) || !isRecord(value.scripts)) return null;
  const scripts: Record<string, GeneratedScript> = {};
  for (const [videoId, script] of Object.entries(value.scripts)) {
    if (!isPlannedVideoId(videoId) || !isRecord(script)) return null;
    const parsed = parseScriptOutput(JSON.stringify(script));
    if (!parsed) return null;
    scripts[videoId] = parsed;
  }
  return { scripts };
}

/** A task as the database answers it, or null. */
export function parseExecutionTask(value: unknown): ExecutionTaskDto | null {
  if (
    !isRecord(value) ||
    !isUuid(value.id) ||
    !(TASK_STATUSES as readonly unknown[]).includes(value.status)
  )
    return null;
  const { statusReason, contentHash, approvedAt, createdAt, updatedAt } = value;
  const result = parseResult(value.result);
  if (
    (statusReason !== null && typeof statusReason !== "string") ||
    typeof contentHash !== "string" ||
    typeof approvedAt !== "string" ||
    typeof createdAt !== "string" ||
    typeof updatedAt !== "string" ||
    (value.result !== null && value.result !== undefined && result === null)
  )
    return null;
  return {
    id: value.id,
    status: value.status as TaskStatus,
    statusReason,
    contentHash,
    result,
    approvedAt,
    createdAt,
    updatedAt,
  };
}

// ---------------------------------------------------------------------------------------------------------
// One script per video (prompt nex.marketing.channel-script). Prepared for a worker; nothing calls it today.
// ---------------------------------------------------------------------------------------------------------

export const SCRIPT_LIMITS = { hook: 600, development: 3_000, closing: 600 } as const;

export const REQUIREMENT_CODES = [
  "database",
  "serviceKey",
  "activation",
  "workerBinding",
  "prompt",
] as const;
export type RequirementCode = (typeof REQUIREMENT_CODES)[number];
/** What is missing before a model may be called. Names only, never a value. */
export type Requirement = { code: RequirementCode; need: string };
export type Readiness = { ready: boolean; missing: Requirement[] };

export type ScriptRequest = {
  tenantId: string;
  /** the server task */ taskId: string;
  videoId: string;
  channel: string;
  audience: string;
  angle: string;
  pillar: string;
  title: string;
  narration: Narration;
};
export const SCRIPT_FAILURES = [
  "no_budget",
  "budget_exceeded",
  "call_limit_reached",
  "budget_unavailable",
  "already_requested",
  "input_too_long",
  "provider_rejected",
  "uncertain",
  "invalid_output",
] as const;
export type ScriptFailure = (typeof SCRIPT_FAILURES)[number];
export type ScriptResponse =
  | { status: "completed"; script: GeneratedScript }
  | { status: "blocked"; missing: Requirement[] }
  | { status: "failed"; reason: ScriptFailure };

// Links, addresses, phone numbers, percentages, money and promises: a script written without research must carry none of them.
const FORBIDDEN: readonly RegExp[] = [
  /https?:\/\/|www\./i,
  /[^\s@]+@[^\s@]+\.[^\s@]+/,
  /\+?\d[\d\s().-]{6,}\d/,
  /\d\s?%/,
  /[$€£]\s?\d|\d\s?(USD|EUR|d[oó]lares|euros)/i,
  /garantiz|ingresos asegurados|sin riesgo|hazte rico/i,
];

/** A model's answer, or null when it must not be used: exactly `hook`, `development` and `closing`, within limits and with nothing it could not know. */
export function parseScriptOutput(raw: string): GeneratedScript | null {
  let value: unknown;
  try {
    value = JSON.parse(
      raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, ""),
    );
  } catch {
    return null;
  }
  if (!isRecord(value) || Object.keys(value).sort().join() !== "closing,development,hook")
    return null;
  const hook = text(value.hook, SCRIPT_LIMITS.hook);
  const development = text(value.development, SCRIPT_LIMITS.development);
  const closing = text(value.closing, SCRIPT_LIMITS.closing);
  if (!hook || !development || !closing) return null;
  return [hook, development, closing].some((part) =>
    FORBIDDEN.some((pattern) => pattern.test(part)),
  )
    ? null
    : { hook, development, closing };
}
