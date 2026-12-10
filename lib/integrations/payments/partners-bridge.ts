// From a KYNOVA membership settlement to the events the existing Partners engine already understands (ADR-0019). It computes NO commission and changes NO rule: the reducer does.
// Only money the subscription ledger APPLIED counts. It is pure and NOT WIRED: saving the program's state needs a server function that does not exist yet (today only a signed-in member can).

import type { LedgerAnswer, MembershipProvider } from "@/lib/contracts/membership-payments";
import type { PartnerEvent } from "@/lib/contracts/platform/partners";

export type Bridged = {
  events: PartnerEvent[];
  /** set when a person has to decide; no event is produced */ review: string | null;
};
const none = (review: string | null = null): Bridged => ({ events: [], review });

// A redelivered PAYMENT yields the same event again (the reducer refuses an invoice it already has, so nothing is lost or counted twice). A redelivered REVERSAL yields nothing: on a commission
// already paid out the reducer would record the recovery a second time. Wiring must therefore keep its own mark of the reversals it saved.
/** `programTenantId` is KYNOVA's own company, the one that runs the program; the referred customer is the company that paid. A company's own referral program never goes through here. */
export function partnerEventsForMembership(
  programTenantId: string,
  provider: MembershipProvider,
  answer: LedgerAnswer,
): Bridged {
  if (
    (answer.duplicate && answer.kind !== "payment") ||
    !answer.tenantId ||
    !answer.paymentId ||
    !answer.occurredAt ||
    answer.tenantId === programTenantId
  )
    return none();
  const base = {
    tenantId: programTenantId,
    actor: "system",
    at: new Date(answer.occurredAt).toISOString(),
  };
  const invoiceId = `${provider}:${answer.paymentId}`;
  if (answer.kind === "payment") {
    if (answer.disposition !== "applied")
      return none(answer.disposition === "held" ? "payment_held_by_the_ledger" : null);
    if (answer.currency !== "USD") return none("currency_conversion_pending");
    if (!answer.grossMinor || !answer.planCode || !answer.periodStartsAt)
      return none("payment_incomplete");
    return {
      events: [
        {
          ...base,
          type: "membership.paid",
          clientRef: answer.tenantId,
          invoiceId,
          planId: answer.planCode,
          amountMicros: answer.grossMinor * 10_000,
          periodStart: new Date(answer.periodStartsAt).toISOString(),
        },
      ],
      review: null,
    };
  }
  if (!answer.kind || answer.disposition !== "recorded") return none();
  // the engine voids the whole commission of a payment: a partial adjustment is not forced into that
  if (!answer.fullyReversed) return none("partial_adjustment_pending");
  return {
    events: [
      {
        ...base,
        type: "payment.reversed",
        invoiceId,
        kind: answer.kind === "refund" ? "refund" : "chargeback",
      },
    ],
    review: null,
  };
}
