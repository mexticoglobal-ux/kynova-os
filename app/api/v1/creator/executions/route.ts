import { api, fail, invalid, ok, readBody, tenantParam } from "@/lib/api/handler";
import { can } from "@/lib/contracts/backend";
import { parseExecutionRequest } from "@/lib/contracts/creator-execution";

export const dynamic = "force-dynamic";

// The creator execution tasks of a company (ADR-0039). GET lists them for its members; POST records the explicit approval of a package as a task, once per
// content (the database computes the key), for members who may write. The wrapper checks configuration, same origin and a verified user.
// NOTHING IS EXECUTED HERE: no model, no provider, no budget, no publication. A task waits, blocked, until a worker exists.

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
  const result = await db.requestCreatorExecution(input.tenantId, input.package);
  if (!result.provisioned) return fail("not_provisioned", 503);
  return ok({ created: result.created, task: result.task }, result.created ? 201 : 200);
});
