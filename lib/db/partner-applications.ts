import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  PartnerApplicationReview,
  PartnerApplicationSelf,
  PartnerApplicationStatus,
} from "@/lib/contracts/platform/partners";
import { BackendError, errorOf } from "./backend";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isStatus = (value: unknown): value is PartnerApplicationStatus =>
  value === "pending" || value === "accepted" || value === "rejected";

function parseSelf(value: unknown): PartnerApplicationSelf | null {
  if (value === null) return null;
  if (!isRecord(value) || !isStatus(value.status) || typeof value.createdAt !== "string")
    throw new BackendError("unavailable");
  return { status: value.status, createdAt: value.createdAt };
}

function parseReviewList(value: unknown): PartnerApplicationReview[] {
  if (!Array.isArray(value)) throw new BackendError("unavailable");
  return value.map((row) => {
    if (
      !isRecord(row) ||
      typeof row.id !== "string" ||
      typeof row.email !== "string" ||
      typeof row.name !== "string" ||
      typeof row.countryCode !== "string" ||
      typeof row.phone !== "string" ||
      typeof row.adultConfirmedAt !== "string" ||
      typeof row.referralExperience !== "string" ||
      !isStatus(row.status) ||
      typeof row.createdAt !== "string"
    )
      throw new BackendError("unavailable");
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      countryCode: row.countryCode,
      phone: row.phone,
      adultConfirmedAt: row.adultConfirmedAt,
      referralExperience: row.referralExperience,
      status: row.status,
      createdAt: row.createdAt,
    };
  });
}

async function rpcData<T>(client: SupabaseClient, name: string, args?: Record<string, unknown>) {
  const { data, error } = await client.rpc(name, args as never);
  if (error) throw errorOf(error);
  return data as T;
}

export async function resolvePartnerApplicationProgram(client: SupabaseClient) {
  const value = await rpcData<unknown>(client, "resolve_partner_application_program");
  if (value === null) return null;
  if (typeof value !== "string") throw new BackendError("unavailable");
  return value;
}

export async function getPartnerApplicationForUser(client: SupabaseClient, tenantId: string) {
  return parseSelf(
    await rpcData<unknown>(client, "partner_application_for_user", { p_tenant: tenantId }),
  );
}

export async function submitPartnerApplication(
  client: SupabaseClient,
  input: {
    tenantId: string;
    name: string;
    countryCode: string;
    phone: string;
    adultConfirmed: boolean;
    privacyAccepted: boolean;
    referralExperience: string;
  },
) {
  return parseSelf(
    await rpcData<unknown>(client, "submit_partner_application", {
      p_tenant: input.tenantId,
      p_full_name: input.name,
      p_country_code: input.countryCode,
      p_phone: input.phone,
      p_adult_confirmed: input.adultConfirmed,
      p_privacy_accepted: input.privacyAccepted,
      p_referral_experience: input.referralExperience,
    }),
  );
}

export async function listPartnerApplications(client: SupabaseClient, tenantId: string) {
  return parseReviewList(
    await rpcData<unknown>(client, "list_partner_applications", { p_tenant: tenantId }),
  );
}

export async function decidePartnerApplication(
  client: SupabaseClient,
  tenantId: string,
  applicationId: string,
  decision: "accepted" | "rejected",
) {
  return rpcData<unknown>(client, "decide_partner_application", {
    p_tenant: tenantId,
    p_application: applicationId,
    p_decision: decision,
  });
}
