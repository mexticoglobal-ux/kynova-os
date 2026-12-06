import type { NextRequest } from "next/server";
import { membershipWebhookDepsFromEnv } from "@/lib/integrations/payments/server";
import { handleMembershipWebhook } from "@/lib/integrations/payments/webhook-handler";

export const dynamic = "force-dynamic";

// Notifications of the providers that collect KYNOVA memberships (ADR-0041). Public by nature: the provider's signature is the authentication, and every provider answers 503
// until it is explicitly activated and configured. No browser route activates anything. No rate limiting yet (pending before enabling).
export async function POST(request: NextRequest, route: { params: Promise<{ provider: string }> }) {
  const { provider } = await route.params;
  return handleMembershipWebhook(provider, request, membershipWebhookDepsFromEnv(process.env));
}
