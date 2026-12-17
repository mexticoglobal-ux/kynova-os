import { PLANS } from "@/lib/contracts/platform/billing-catalog";

/** Financial guardrails for monthly included model use. Money is in micro-USD. */
export const AI_QUOTA_POLICY = {
  retainedTargetBasisPoints: 8_000,
  partnerCommissionMaxBasisPoints: 1_000,
  paypalCostaRicaBasisPoints: 540,
  operationsReserveBasisPoints: 300,
  paypalFixedFeeMicros: 300_000,
} as const;

const BASIS_POINTS = 10_000;
const planById = new Map(PLANS.map((plan) => [plan.id, plan]));
const requiredPlan = (id: string) => {
  const plan = planById.get(id);
  if (!plan) throw new Error(`Missing commercial plan: ${id}`);
  return plan;
};

/** Calculates the monthly AI ceiling after the retained target, partner ceiling, PayPal CR fee, and operations reserve. */
export function calculateIncludedAiCapMicros(monthlyPriceMicros: number): number {
  if (!Number.isSafeInteger(monthlyPriceMicros) || monthlyPriceMicros < 0) {
    throw new RangeError("monthlyPriceMicros must be a non-negative safe integer");
  }
  const availableBasisPoints =
    BASIS_POINTS -
    AI_QUOTA_POLICY.retainedTargetBasisPoints -
    AI_QUOTA_POLICY.partnerCommissionMaxBasisPoints -
    AI_QUOTA_POLICY.paypalCostaRicaBasisPoints -
    AI_QUOTA_POLICY.operationsReserveBasisPoints;
  return Math.max(
    0,
    Math.floor((monthlyPriceMicros * availableBasisPoints) / BASIS_POINTS) -
      AI_QUOTA_POLICY.paypalFixedFeeMicros,
  );
}

/** Internal plan limits. Spend caps are granted per paid billing period; task counts remain separate. Enterprise is quoted individually. */
export const INCLUDED_AI_QUOTAS = {
  starter: {
    monthlySpendCapMicros: calculateIncludedAiCapMicros(requiredPlan("starter").monthlyMicros),
    monthlyAiTasks: requiredPlan("starter").limits.aiTasks,
  },
  professional: {
    monthlySpendCapMicros: calculateIncludedAiCapMicros(requiredPlan("professional").monthlyMicros),
    monthlyAiTasks: requiredPlan("professional").limits.aiTasks,
  },
  business: {
    monthlySpendCapMicros: calculateIncludedAiCapMicros(requiredPlan("business").monthlyMicros),
    monthlyAiTasks: requiredPlan("business").limits.aiTasks,
  },
} as const;
