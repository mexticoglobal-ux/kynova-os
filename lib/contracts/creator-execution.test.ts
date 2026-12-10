import { describe, expect, it } from "vitest";
import {
  parseCreatorScriptRunRequest,
  parseExecutionTask,
  parseScriptOutput,
} from "./creator-execution";

const TENANT = "67000000-0000-4000-8000-0000000000a1";
const ID = "67000000-0000-4000-8000-0000000000b1";
const SCRIPT = {
  hook: "Pregunta para iniciar",
  development: "Explicación que debe revisarse.",
  closing: "Cierre breve",
};
const TASK = {
  id: ID,
  status: "queued",
  statusReason: null,
  contentHash: "a".repeat(64),
  result: { scripts: { "plan-video-1": SCRIPT } },
  approvedAt: "2026-11-27T12:00:00Z",
  createdAt: "2026-11-27T12:00:00Z",
  updatedAt: "2026-11-27T12:00:00Z",
};

describe("creator execution result contract", () => {
  it("accepts only a valid tenant and planned video id for script generation", () => {
    expect(parseCreatorScriptRunRequest({ tenantId: TENANT, videoId: "plan-video-1" })).toEqual({
      tenantId: TENANT,
      videoId: "plan-video-1",
    });
    expect(parseCreatorScriptRunRequest({ tenantId: TENANT, videoId: "plan-video-12" })).toEqual({
      tenantId: TENANT,
      videoId: "plan-video-12",
    });
    expect(
      parseCreatorScriptRunRequest({ tenantId: TENANT, videoId: "plan-video-1", extra: true }),
    ).toBeNull();
    expect(parseCreatorScriptRunRequest({ tenantId: TENANT, videoId: "plan-video-99" })).toBeNull();
    expect(parseCreatorScriptRunRequest({ tenantId: TENANT, videoId: "plan-video-13" })).toBeNull();
  });

  it("parses saved scripts and rejects unsafe or malformed results", () => {
    expect(parseExecutionTask(TASK)?.result?.scripts["plan-video-1"]).toEqual(SCRIPT);
    expect(
      parseExecutionTask({
        ...TASK,
        result: { scripts: { "plan-video-1": { ...SCRIPT, closing: "Garantiza ingresos." } } },
      }),
    ).toBeNull();
    expect(parseExecutionTask({ ...TASK, result: { scripts: { "other-id": SCRIPT } } })).toBeNull();
  });

  it("rejects unsupported claims before display", () => {
    expect(
      parseScriptOutput(
        JSON.stringify({ ...SCRIPT, development: "Ganancia de $500 garantizada." }),
      ),
    ).toBeNull();
  });
});
