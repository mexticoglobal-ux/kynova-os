import { describe, expect, it, vi } from "vitest";
import type { BudgetStore } from "@/lib/contracts/ai-budget";
import { CREATOR_ACTIVATION, creatorReadiness, generateCreatorScript } from "./creator";

const TENANT = "67000000-0000-4000-8000-0000000000a1";
const OTHER_TENANT = "67000000-0000-4000-8000-0000000000a2";
const USER = "67000000-0000-4000-8000-000000000001";

const configuredEnv = (activation = TENANT) => ({
  SUPABASE_URL: "https://example.supabase.co",
  SUPABASE_PUBLISHABLE_KEY: "publishable-test-key",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-test-key",
  [CREATOR_ACTIVATION]: activation,
});

describe("Creator AI readiness", () => {
  it("requires the tenant-specific activation, Workers AI binding, and an active prompt", () => {
    const readiness = creatorReadiness(configuredEnv(OTHER_TENANT), TENANT, false);

    expect(readiness.ready).toBe(false);
    expect(readiness.missing.map((item) => item.code)).toEqual([
      "activation",
      "workerBinding",
      "prompt",
    ]);
    expect(JSON.stringify(readiness)).not.toContain("service-role-test-key");
  });

  it("blocks a draft prompt before reserving budget or reaching the provider", async () => {
    const reserve = vi.fn<BudgetStore["reserve"]>();
    const store: BudgetStore = {
      reserve,
      settle: vi.fn<BudgetStore["settle"]>(),
      release: vi.fn<BudgetStore["release"]>(),
    };
    const run = vi.fn();

    const result = await generateCreatorScript({
      store,
      requestedBy: USER,
      env: configuredEnv(),
      input: {
        tenantId: TENANT,
        taskId: "67000000-0000-4000-8000-0000000000b1",
        videoId: "plan-video-1",
        channel: "Canal ficticio",
        audience: "Audiencia ficticia",
        angle: "Un ejemplo sin afirmaciones no verificadas",
        pillar: "Pilar ficticio",
        title: "Título ficticio",
        narration: "synthetic",
      },
      executor: { workersAi: { run } as never },
    });

    expect(result).toMatchObject({ status: "blocked" });
    expect(result.status === "blocked" && result.missing.map((item) => item.code)).toEqual([
      "prompt",
    ]);
    expect(reserve).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });
});
