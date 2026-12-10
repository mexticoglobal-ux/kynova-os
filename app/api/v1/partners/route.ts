import { api, fail, invalid, ok, readBody, tenantParam } from "@/lib/api/handler";
import { can, parseTenantId } from "@/lib/contracts/backend";
import {
  PARTNER_CATEGORIES,
  validTierThresholds,
  type PartnerCategory,
  type PartnerEvent,
} from "@/lib/contracts/platform/partners";

export const dynamic = "force-dynamic";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
function text(input: Record<string, unknown>, key: string, max = 500): string | null {
  const value = input[key];
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : null;
}

/** Only owner/member operations are exposed here. Billing events and referral attribution are server integrations, never caller-supplied commands. */
function parseCommand(body: unknown, tenantId: string, actor: string): PartnerEvent | null {
  const input = record(body);
  if (!input) return null;
  const base = { tenantId, actor, at: new Date().toISOString() };
  const type = text(input, "type", 60);
  switch (type) {
    case "program.create": {
      const linkBase = input.linkBase === undefined ? undefined : text(input, "linkBase", 500);
      if (input.linkBase !== undefined && !linkBase) return null;
      return { ...base, type, ...(linkBase ? { linkBase } : {}) };
    }
    case "program.setTierThresholds":
      return validTierThresholds(input.tierThresholds)
        ? { ...base, type, tierThresholds: input.tierThresholds }
        : null;
    case "partner.register": {
      const name = text(input, "name", 120);
      const email = text(input, "email", 254);
      const kind = input.kind;
      const category = input.category;
      if (!name || !email || (kind !== "person" && kind !== "company")) return null;
      if (category !== undefined && !PARTNER_CATEGORIES.some((item) => item.id === category))
        return null;
      return {
        ...base,
        type,
        name,
        email,
        kind,
        ...(category ? { category: category as PartnerCategory } : {}),
      };
    }
    case "partner.approve":
    case "partner.reinstate":
    case "payout.request":
    case "payout.approve": {
      const key = type === "payout.approve" ? "payoutId" : "partnerId";
      const id = text(input, key, 80);
      return id ? ({ ...base, type, [key]: id } as PartnerEvent) : null;
    }
    case "partner.suspend":
    case "partner.close":
    case "payout.reject": {
      const idKey = type === "payout.reject" ? "payoutId" : "partnerId";
      const id = text(input, idKey, 80);
      const reason = text(input, "reason", 500);
      return id && reason ? ({ ...base, type, [idKey]: id, reason } as PartnerEvent) : null;
    }
    case "partner.setTier": {
      const partnerId = text(input, "partnerId", 80);
      const tierId = text(input, "tierId", 30);
      const agreementRef = text(input, "agreementRef", 200);
      return partnerId && tierId && agreementRef
        ? { ...base, type, partnerId, tierId, agreementRef }
        : null;
    }
    case "program.admin": {
      const userId = text(input, "userId", 80);
      return userId && typeof input.enabled === "boolean"
        ? { ...base, type, userId, enabled: input.enabled }
        : null;
    }
    case "validation.run":
      return { ...base, type };
    case "payout.markPaid": {
      const payoutId = text(input, "payoutId", 80);
      const rail = text(input, "rail", 40);
      const reference = text(input, "reference", 200);
      return payoutId && rail && reference ? { ...base, type, payoutId, rail, reference } : null;
    }
    default:
      return null;
  }
}

export const GET = api(async ({ db, request }) => {
  const tenantId = tenantParam(request);
  if (!tenantId) return invalid();
  const session = await db.bootstrap();
  if (!session.memberships.some((membership) => membership.tenantId === tenantId))
    return fail("forbidden", 403);
  const result = await db.getPartnerState(tenantId);
  return result.provisioned
    ? ok({ state: result.state, revision: result.revision })
    : fail("not_provisioned", 503);
});

export const POST = api(async ({ db, userId, request }) => {
  const body = record(await readBody(request));
  const tenantId = parseTenantId(body?.tenantId);
  const event = tenantId ? parseCommand(body?.command, tenantId, userId) : null;
  if (!tenantId || !event) return invalid();

  const session = await db.bootstrap();
  const membership = session.memberships.find((item) => item.tenantId === tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);

  const result = await db.runPartnerCommand(tenantId, event);
  if (!result.provisioned) return fail("not_provisioned", 503);
  if (!result.accepted) return fail(result.errorCode ?? "command_rejected", 409);
  return ok({ state: result.state, revision: result.revision });
});
