import { getCloudflareContext } from "@opennextjs/cloudflare";
import { creatorReadiness } from "@/lib/ai/creator";
import type { EnvSource } from "@/lib/backend/env";

export type CreatorExecutionMessage = { tenantId: string; taskId: string };
type CreatorQueueEnv = { CREATOR_EXECUTION_QUEUE?: Queue<CreatorExecutionMessage> };

/** Refuse requests before persisting them unless this exact tenant can run the Preview worker. */
export async function creatorExecutionReadiness(tenantId: string) {
  const { env } = await getCloudflareContext({ async: true });
  const source = env as unknown as EnvSource;
  const runtime = env as unknown as { AI?: unknown };
  return creatorReadiness(source, tenantId, Boolean(runtime.AI));
}

export async function hasCreatorExecutionQueue() {
  const { env } = await getCloudflareContext({ async: true });
  return Boolean((env as CreatorQueueEnv).CREATOR_EXECUTION_QUEUE);
}

/** Sends only opaque identifiers; approved content and credentials never enter queue storage. */
export async function enqueueCreatorExecution(message: CreatorExecutionMessage) {
  const { env } = await getCloudflareContext({ async: true });
  const queue = (env as CreatorQueueEnv).CREATOR_EXECUTION_QUEUE;
  if (!queue) return false;
  await queue.send(message);
  return true;
}
