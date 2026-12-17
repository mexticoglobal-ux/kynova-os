// Server-only privileged write for model results. The service key reaches exactly one database function;
// it is never exposed to the browser and cannot mutate the task table directly.
import {
  parseExecutionRequest,
  parseExecutionTask,
  type ExecutionPayload,
  type GeneratedScript,
  type ExecutionTaskDto,
} from "@/lib/contracts/creator-execution";
import type { EnvSource } from "@/lib/backend/env";
import { EnvSecretsProvider, SecretsManager } from "@/lib/backend/secrets";
import { loadConfig } from "@/lib/backend/env";
import { SupabaseClients } from "@/lib/db/core-clients";
import { BackendError, errorOf } from "@/lib/db/backend";
import { isUuid } from "@/lib/contracts/tenancy";

export type ClaimedCreatorExecution = {
  requestedBy: string;
  payload: ExecutionPayload;
  task: ExecutionTaskDto;
};

async function creatorServiceClient(env: EnvSource) {
  return new SupabaseClients(
    loadConfig(env),
    new SecretsManager(new EnvSecretsProvider(env)),
  ).serviceClient();
}

/** Claims one durable task for a short lease; only the queue consumer may call this RPC. */
export async function claimCreatorExecutionServer(
  env: EnvSource,
  tenantId: string,
  taskId: string,
): Promise<ClaimedCreatorExecution | "busy" | "done"> {
  const client = await creatorServiceClient(env);
  const { data, error } = await client.rpc("claim_creator_execution", {
    p_tenant: tenantId,
    p_task: taskId,
  });
  if (error) throw errorOf(error);
  if (!data || typeof data !== "object" || !("state" in data))
    throw new BackendError("unavailable");
  const row = data as Record<string, unknown>;
  if (row.state === "busy") return "busy";
  if (row.state === "completed" || row.state === "not_runnable" || row.state === "not_found")
    return "done";
  const request = parseExecutionRequest({ tenantId, approval: "package", package: row.payload });
  const task = parseExecutionTask(row.task);
  if (row.state !== "claimed" || !isUuid(row.requestedBy) || !request || !task)
    throw new BackendError("unavailable");
  return { requestedBy: row.requestedBy, payload: request.package, task };
}

/** Stops a task when a non-retryable gate or model result prevents completion. */
export async function finishCreatorExecutionServer(
  env: EnvSource,
  input: { tenantId: string; taskId: string; status: "blocked" | "failed"; reason: string },
): Promise<void> {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(input.reason)) throw new BackendError("invalid");
  const client = await creatorServiceClient(env);
  const { error } = await client.rpc("finish_creator_execution", {
    p_tenant: input.tenantId,
    p_task: input.taskId,
    p_status: input.status,
    p_reason: input.reason,
  });
  if (error) throw errorOf(error);
}

export async function saveCreatorScriptServer(
  env: EnvSource,
  input: { tenantId: string; taskId: string; videoId: string; script: GeneratedScript },
): Promise<ExecutionTaskDto> {
  const client = await creatorServiceClient(env);
  const { data, error } = await client.rpc("save_creator_script", {
    p_tenant: input.tenantId,
    p_task: input.taskId,
    p_video: input.videoId,
    p_script: input.script,
  });
  if (error) throw errorOf(error);
  const task = parseExecutionTask(data);
  if (!task) throw new BackendError("unavailable");
  return task;
}
