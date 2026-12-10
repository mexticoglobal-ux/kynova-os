import type { NextRequest } from "next/server";
import {
  handleWhatsappNotification,
  handleWhatsappVerification,
} from "@/lib/integrations/whatsapp/handler";
import { whatsappDepsFromEnv } from "@/lib/integrations/whatsapp/server";

export const dynamic = "force-dynamic";

// The WhatsApp webhook (inbound only). It takes precedence over the generic /api/v1/inbound/[provider] door, which keeps answering 501 for every other provider.
// GET answers Meta's verification challenge. POST verifies the signature, keeps the TEXT messages of the notification through ingest_inbound_event (one company per inbound
// key, deduplicated per event) and answers nobody: it never replies, sends or calls another service. Nothing is stored unless the signature is valid.
// KNOWN LIMITS: no rate limiting yet (the signature and the size cap come first); one app per company (the company comes from the key in the URL, `?key=`).

export const GET = (request: NextRequest) =>
  handleWhatsappVerification(request, whatsappDepsFromEnv(process.env));
export const POST = (request: NextRequest) =>
  handleWhatsappNotification(request, whatsappDepsFromEnv(process.env));
