import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/handler", () => ({
  api: (handler: () => Promise<Response>) => async (_request: NextRequest, _route: unknown) =>
    handler(),
  fail: (code: string, status: number) => Response.json({ error: code }, { status }),
}));

import { POST } from "./route";

describe("POST /api/v1/creator/executions/:taskId/scripts", () => {
  it("does not let browser requests bypass the background worker", async () => {
    const response = await POST(
      new NextRequest("https://kynova.test/api/v1/creator/executions/task/scripts", {
        method: "POST",
      }),
      { params: Promise.resolve({ taskId: "task" }) },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "background_execution_only" });
  });
});
