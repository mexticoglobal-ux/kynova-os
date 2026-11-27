import type { SupabaseClient } from "@supabase/supabase-js";
import { parseExecutionTask, type ExecutionPayload, type ExecutionTaskDto } from "@/lib/contracts/creator-execution";
import { BackendError, errorOf } from "./backend";

// The creator execution tasks (ADR-0039, migration 20261129000100_creator_execution_tasks.sql): the only access to them, always with the USER's client, so
// the database applies the company's permissions. The migration may not be applied yet: that is reported as "not provisioned", never as an empty list.

// PostgREST or Postgres saying the function or the table is not there.
const MISSING_CODES = new Set(["PGRST202", "PGRST205", "42883", "42P01"]);

export type NotProvisioned = { provisioned: false };
export type RequestedTask = { provisioned: true; created: boolean; task: ExecutionTaskDto };
export type TaskList = { provisioned: true; tasks: ExecutionTaskDto[] };

const COLUMNS = "id, status, statusReason:status_reason, contentHash:content_hash, approvedAt:approved_at, createdAt:created_at, updatedAt:updated_at";

export async function requestCreatorExecution(client: SupabaseClient, tenantId: string, payload: ExecutionPayload): Promise<RequestedTask | NotProvisioned> {
  const { data, error } = await client.rpc("request_creator_execution", { p_tenant: tenantId, p_payload: payload });
  if (error) {
    if (MISSING_CODES.has(error.code)) return { provisioned: false };
    throw errorOf(error);
  }
  const answer = data as { created?: unknown; task?: unknown } | null;
  const task = parseExecutionTask(answer?.task);
  if (!task || typeof answer?.created !== "boolean") throw new BackendError("unavailable");
  return { provisioned: true, created: answer.created, task };
}

export async function listCreatorExecutions(client: SupabaseClient, tenantId: string, limit = 50): Promise<TaskList | NotProvisioned> {
  // the company filter is explicit AND enforced by RLS
  const { data, error } = await client.from("creator_execution_tasks").select(COLUMNS).eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(limit);
  if (error) {
    if (MISSING_CODES.has(error.code)) return { provisioned: false };
    throw errorOf(error);
  }
  const tasks = (data ?? []).map(parseExecutionTask);
  if (tasks.some((task) => task === null)) throw new BackendError("unavailable");
  return { provisioned: true, tasks: tasks as ExecutionTaskDto[] };
}
