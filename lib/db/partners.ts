// Durable Partners state. Reads use the signed-in user's JWT and RLS; writes go
// through one security-definer compare-and-swap RPC so two simultaneous events
// cannot overwrite each other.
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  newPartnerState,
  PARTNER_STATE_TABLE,
  reducePartners,
  type PartnerEvent,
  type PartnerPortalData,
  type PartnerState,
} from "@/lib/contracts/platform/partners";
import { BackendError, errorOf } from "./backend";

const MISSING_CODES = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);
export type PartnerStateRead =
  { provisioned: false } | { provisioned: true; state: PartnerState; revision: number };
export type PartnerCommandResult = PartnerStateRead & { accepted?: boolean; errorCode?: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === "string";

function parsePartnerPortal(value: unknown): PartnerPortalData | null {
  if (value === null) return null;
  if (!isRecord(value) || !isRecord(value.partner) || !isRecord(value.metrics))
    throw new BackendError("unavailable");
  const { partner, metrics } = value;
  if (
    !isText(partner.name) ||
    partner.category !== "referral" ||
    partner.status !== "active" ||
    !["registered", "silver", "gold", "platinum", "diamond", "strategic"].includes(
      String(partner.tier),
    ) ||
    !isFiniteNumber(partner.ratePercent) ||
    !isText(partner.code) ||
    !isText(partner.link)
  )
    throw new BackendError("unavailable");
  const metricKeys = [
    "activePayingClients",
    "signups",
    "validatingMicros",
    "approvedMicros",
    "paidMicros",
    "availableMicros",
    "minimumPayoutMicros",
  ] as const;
  if (metricKeys.some((key) => !isFiniteNumber(metrics[key])))
    throw new BackendError("unavailable");
  if (
    !Array.isArray(value.clients) ||
    !Array.isArray(value.commissions) ||
    !Array.isArray(value.payouts)
  )
    throw new BackendError("unavailable");
  const clients = value.clients.map((entry) => {
    if (
      !isRecord(entry) ||
      !isText(entry.label) ||
      !["signedUp", "active", "paused", "churned", "rejected"].includes(String(entry.status)) ||
      !isText(entry.since) ||
      (entry.planId !== undefined && !isText(entry.planId))
    )
      throw new BackendError("unavailable");
    return {
      label: entry.label,
      status: entry.status as PartnerPortalData["clients"][number]["status"],
      ...(isText(entry.planId) ? { planId: entry.planId } : {}),
      since: entry.since,
    };
  });
  const commissions = value.commissions.map((entry) => {
    if (
      !isRecord(entry) ||
      !isText(entry.periodStart) ||
      !isFiniteNumber(entry.amountMicros) ||
      !["validating", "approved", "paid", "voided"].includes(String(entry.status)) ||
      !isText(entry.validUntil)
    )
      throw new BackendError("unavailable");
    return {
      periodStart: entry.periodStart,
      amountMicros: entry.amountMicros,
      status: entry.status as PartnerPortalData["commissions"][number]["status"],
      validUntil: entry.validUntil,
    };
  });
  const payouts = value.payouts.map((entry) => {
    if (
      !isRecord(entry) ||
      !isFiniteNumber(entry.amountMicros) ||
      !["requested", "approved", "paid", "rejected"].includes(String(entry.status)) ||
      !isText(entry.requestedAt) ||
      (entry.paidAt !== undefined && entry.paidAt !== null && !isText(entry.paidAt))
    )
      throw new BackendError("unavailable");
    return {
      amountMicros: entry.amountMicros,
      status: entry.status as PartnerPortalData["payouts"][number]["status"],
      requestedAt: entry.requestedAt,
      ...(isText(entry.paidAt) ? { paidAt: entry.paidAt } : {}),
    };
  });
  return {
    partner: {
      name: partner.name,
      category: "referral",
      status: "active",
      tier: partner.tier as PartnerPortalData["partner"]["tier"],
      ratePercent: partner.ratePercent,
      code: partner.code,
      link: partner.link,
    },
    metrics: Object.fromEntries(
      metricKeys.map((key) => [key, metrics[key]]),
    ) as PartnerPortalData["metrics"],
    clients,
    commissions,
    payouts,
  };
}

/** The database function verifies the signed-in user's confirmed email and returns a PII-minimal self view. */
export async function readPartnerPortal(client: SupabaseClient): Promise<PartnerPortalData | null> {
  const { data, error } = await client.rpc("partner_portal_snapshot");
  if (error) throw errorOf(error);
  return parsePartnerPortal(data);
}

function parseState(value: unknown, tenantId: string): PartnerState | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const keys = [
    "programs",
    "partners",
    "clicks",
    "clients",
    "commissions",
    "adjustments",
    "payouts",
    "audit",
  ] as const;
  if (!Number.isSafeInteger(row.sequence) || (row.sequence as number) < 0) return null;
  for (const key of keys) {
    const items = row[key];
    if (
      !Array.isArray(items) ||
      items.some(
        (item) =>
          typeof item !== "object" ||
          item === null ||
          (item as { tenantId?: unknown }).tenantId !== tenantId,
      )
    )
      return null;
  }
  return row as unknown as PartnerState;
}

export async function readPartnerState(
  client: SupabaseClient,
  tenantId: string,
): Promise<PartnerStateRead> {
  const { data, error } = await client
    .from(PARTNER_STATE_TABLE)
    .select("state,revision")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    if (MISSING_CODES.has(error.code)) return { provisioned: false };
    throw errorOf(error);
  }
  if (!data) return { provisioned: true, state: newPartnerState(), revision: 0 };
  const state = parseState(data.state, tenantId);
  if (!state || !Number.isSafeInteger(data.revision) || data.revision < 1)
    throw new BackendError("unavailable");
  return { provisioned: true, state, revision: data.revision };
}

export async function runPartnerCommand(
  client: SupabaseClient,
  tenantId: string,
  event: PartnerEvent,
): Promise<PartnerCommandResult> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await readPartnerState(client, tenantId);
    if (!current.provisioned) return current;
    const reduced = reducePartners(current.state, event);
    if (reduced.error)
      return { ...current, accepted: false, errorCode: reduced.errorCode ?? "invalid" };

    const { data, error } = await client.rpc("save_partner_program_state", {
      p_tenant: tenantId,
      p_state: reduced.state,
      p_expected_revision: current.revision,
    });
    if (error?.code === "40001") continue;
    if (error) {
      if (MISSING_CODES.has(error.code)) return { provisioned: false };
      throw errorOf(error);
    }
    const saved = data as { revision?: unknown; state?: unknown } | null;
    const state = parseState(saved?.state, tenantId);
    const revision = saved?.revision;
    if (!state || typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 1)
      throw new BackendError("unavailable");
    return { provisioned: true, state, revision, accepted: true };
  }
  throw new BackendError("conflict");
}
