import { describe, expect, it } from "vitest";
import { INCLUDED_AI_QUOTAS, calculateIncludedAiCapMicros } from "./plan-quotas";

describe("included monthly AI quotas", () => {
  it("uses the agreed 80% retention target, 10% partner ceiling, PayPal CR fee, and 3% operations reserve", () => {
    expect(INCLUDED_AI_QUOTAS).toEqual({
      starter: { monthlySpendCapMicros: 3_684_000, monthlyAiTasks: 300 },
      professional: { monthlySpendCapMicros: 9_284_000, monthlyAiTasks: 3_000 },
      business: { monthlySpendCapMicros: 23_700_000, monthlyAiTasks: 15_000 },
    });
  });

  it("never assigns a negative allowance and rejects invalid money", () => {
    expect(calculateIncludedAiCapMicros(0)).toBe(0);
    expect(() => calculateIncludedAiCapMicros(-1)).toThrow(RangeError);
    expect(() => calculateIncludedAiCapMicros(Number.NaN)).toThrow(RangeError);
  });
});
