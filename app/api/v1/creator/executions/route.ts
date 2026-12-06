import { api, fail, invalid, ok, readBody, tenantParam } from "@/lib/api/handler";
import { can } from "@/lib/contracts/backend";
import { parseExecutionRequest } from "@/lib/contracts/creator-execution";
import {
  creatorExecutionReadiness,
  enqueueCreatorExecution,
  hasCreatorExecutionQueue,
} from "@/lib/creator-execution-queue";

export const dynamic = "force-dynamic";

// The creator execution tasks of a company (ADR-0039). GET lists them for its members; POST records the explicit approval of a package as a task, once per
// content (the database computes the key), for members who may write. The wrapper checks configuration, same origin and a verified user.
// Approval stores the durable task, then queues it for background script generation. The queue stores IDs only.

export const GET = api(async ({ db, request }) => {
  const tenantId = tenantParam(request);
  if (!tenantId) return invalid();
  const session = await db.bootstrap();
  if (!session.memberships.some((row) => row.tenantId === tenantId)) return fail("forbidden", 403);
  const result = await db.listCreatorExecutions(tenantId);
  return result.provisioned ? ok({ tasks: result.tasks }) : fail("not_provisioned", 503);
});

export const POST = api(async ({ db, request }) => {
  const input = parseExecutionRequest(await readBody(request));
  if (!input) return invalid();
  const session = await db.bootstrap();
  const membership = session.memberships.find((row) => row.tenantId === input.tenantId);
  if (!membership || !can(membership.role, "write")) return fail("forbidden", 403);
  let readiness: Awaited<ReturnType<typeof creatorExecutionReadiness>>;
  try {
    readiness = await creatorExecutionReadiness(input.tenantId);
  } catch {
    return fail("runner_unavailable", 503);
  }
  if (!readiness.ready) return fail("generation_not_ready", 503);
  let configured: boolean;
  try {
    configured = await hasCreatorExecutionQueue();
  } catch {
    return fail("runner_unavailable", 503);
  }
  if (!configured) return fail("runner_not_configured", 503);
  const result = await db.requestCreatorExecution(input.tenantId, input.package);
  if (!result.provisioned) return fail("not_provisioned", 503);
  try {
    await enqueueCreatorExecution({ tenantId: input.tenantId, taskId: result.task.id });
  } catch {
    // The durable task is safe to retry: the next approval request is idempotent and re-enqueues it.
    return fail("runner_unavailable", 503);
  }
  return ok({ created: result.created, task: result.task }, result.created ? 201 : 200);
});
