// Data access for Backend Core (ADR-0010). Server only.
// Every call goes through the signed-in user's client: the user's JWT reaches the database, so RLS and the
// functions' own role checks decide what is allowed. The secret key is never used here.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getCreatorExecution,
  listCreatorExecutions,
  requestCreatorExecution,
} from "@/lib/db/creator-executions";
import { readPartnerPortal, readPartnerState, runPartnerCommand } from "@/lib/db/partners";
import {
  decidePartnerApplication,
  getPartnerApplicationForUser,
  listPartnerApplications,
  resolvePartnerApplicationProgram,
  submitPartnerApplication,
} from "@/lib/db/partner-applications";
import type { PartnerEvent } from "@/lib/contracts/platform/partners";
import type { ExecutionPayload } from "@/lib/contracts/creator-execution";
import type {
  ActivityDto,
  AssessmentDto,
  ClientDto,
  ConversationDto,
  LeadDto,
  MessageDto,
  Role,
  ServerDigest,
  SessionDto,
  TeamEntry,
} from "@/lib/contracts/backend";
import type { PartnerPortalData } from "@/lib/contracts/platform/partners";

export type BackendErrorCode =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "invalid"
  | "limit"
  | "unavailable"
  | "customer_opted_out"
  | "reply_retry_limit"
  | "conversation_unavailable"
  | "window_expired"
  | "whatsapp_not_ready"
  | "recipient_changed";

export class BackendError extends Error {
  constructor(readonly code: BackendErrorCode) {
    super(code);
    this.name = "BackendError";
  }
}

// PostgREST forwards the Postgres SQLSTATE in `code` and, for allowlisted WhatsApp rules,
// the exact raised condition in `message`. Never pass arbitrary database text to the client.
export function errorOf(
  error: { code?: string; message?: string } | null | undefined,
): BackendError {
  const code = error?.code ?? "";
  const safeDomainErrors: Readonly<Record<string, BackendErrorCode>> = {
    customer_opted_out: "customer_opted_out",
    reply_retry_limit: "reply_retry_limit",
    conversation_unavailable: "conversation_unavailable",
    whatsapp_window_expired: "window_expired",
    whatsapp_not_ready: "whatsapp_not_ready",
    whatsapp_recipient_changed: "recipient_changed",
  };
  const domainError = error?.message?.trim();
  if (domainError && safeDomainErrors[domainError])
    return new BackendError(safeDomainErrors[domainError]);
  if (domainError === "reply_already_decided" || domainError === "customer_message_changed")
    return new BackendError("conflict");
  if (code === "28000" || code.startsWith("PGRST30")) return new BackendError("unauthorized");
  if (code === "42501") return new BackendError("forbidden");
  if (code === "P0002") return new BackendError("not_found");
  if (code === "23505") return new BackendError("conflict");
  if (code === "22023" || code === "23514" || code === "23503") return new BackendError("invalid");
  if (code === "53400") return new BackendError("limit");
  // Only the code is logged: never the message, which can carry values, and never user data.
  console.error("backend_query_failed", { code: code || null });
  return new BackendError("unavailable");
}

async function rpc<T>(
  client: SupabaseClient,
  name: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = await client.rpc(name, args);
  if (error) throw errorOf(error);
  return data as T;
}

const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export type Cursor = { createdAt: string; id: string };

export function createBackend(client: SupabaseClient) {
  return {
    bootstrap: (displayName?: string) =>
      rpc<SessionDto>(client, "session_bootstrap", { p_display_name: displayName ?? null }),

    // Creator execution tasks (ADR-0039). Both operations use the signed-in user's client and RLS.
    requestCreatorExecution: (tenantId: string, payload: ExecutionPayload) =>
      requestCreatorExecution(client, tenantId, payload),
    listCreatorExecutions: (tenantId: string) => listCreatorExecutions(client, tenantId),
    getCreatorExecution: (tenantId: string, taskId: string) =>
      getCreatorExecution(client, tenantId, taskId),
    getPartnerState: (tenantId: string) => readPartnerState(client, tenantId),
    getMyPartnerPortal: (): Promise<PartnerPortalData | null> => readPartnerPortal(client),
    runPartnerCommand: (tenantId: string, event: PartnerEvent) =>
      runPartnerCommand(client, tenantId, event),
    resolvePartnerApplicationProgram: () => resolvePartnerApplicationProgram(client),
    getPartnerApplicationForUser: (tenantId: string) =>
      getPartnerApplicationForUser(client, tenantId),
    submitPartnerApplication: (input: Parameters<typeof submitPartnerApplication>[1]) =>
      submitPartnerApplication(client, input),
    listPartnerApplications: (tenantId: string) => listPartnerApplications(client, tenantId),
    decidePartnerApplication: (
      tenantId: string,
      applicationId: string,
      decision: "accepted" | "rejected",
    ) => decidePartnerApplication(client, tenantId, applicationId, decision),

    // Companies
    createCompany: (name: string) => rpc<string>(client, "create_company", { p_name: name }),
    createCompanyFromPartnerReferral: async (name: string, code: string) => {
      const { data, error } = await client.rpc("create_company_from_partner_referral", {
        p_name: name,
        p_code: code,
      });
      if (error) {
        if (["PGRST202", "42883"].includes(error.code ?? "")) return null;
        throw errorOf(error);
      }
      if (
        typeof data !== "object" ||
        data === null ||
        typeof (data as { tenantId?: unknown }).tenantId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          (data as { tenantId: string }).tenantId,
        ) ||
        typeof (data as { referralAttributed?: unknown }).referralAttributed !== "boolean"
      )
        throw new BackendError("unavailable");
      return {
        tenantId: (data as { tenantId: string }).tenantId,
        referralAttributed: (data as { referralAttributed: boolean }).referralAttributed,
      };
    },
    renameCompany: (tenantId: string, name: string) =>
      rpc<void>(client, "update_company", { p_tenant: tenantId, p_name: name }),
    deleteCompany: (tenantId: string, confirmName: string) =>
      rpc<void>(client, "delete_company", { p_tenant: tenantId, p_confirm_name: confirmName }),

    // Team
    // Connector connections (ADR-0038): the status of a company's connection, for owners and administrators only (the function checks the role). Never carries a credential.
    connectorStatus: (tenantId: string, connector: string) =>
      rpc<unknown>(client, "connector_connection_status", {
        p_tenant: tenantId,
        p_connector: connector,
      }),
    listTeam: async (tenantId: string) =>
      list<TeamEntry>(await rpc(client, "list_team", { p_tenant: tenantId })),
    invite: (tenantId: string, email: string, role: Exclude<Role, "owner">) =>
      rpc<{ status: "added" | "invited" }>(client, "invite_member", {
        p_tenant: tenantId,
        p_email: email,
        p_role: role,
      }),
    setRole: (tenantId: string, userId: string, role: Role) =>
      rpc<void>(client, "set_member_role", { p_tenant: tenantId, p_user: userId, p_role: role }),
    removeMember: (tenantId: string, userId: string) =>
      rpc<void>(client, "remove_member", { p_tenant: tenantId, p_user: userId }),
    revokeInvitation: (invitationId: string) =>
      rpc<void>(client, "revoke_invitation", { p_invitation: invitationId }),

    // Prospects, leads, approvals
    captureProspect: (tenantId: string, payload: Record<string, unknown>) =>
      rpc<{
        contactId: string;
        leadId: string;
        conversationId: string;
        assessmentRunId: string | null;
        approvalRequestId: string | null;
      }>(client, "capture_prospect", { p_tenant: tenantId, p: payload }),
    listLeads: async (
      tenantId: string,
      options: { status?: string; limit?: number; after?: Cursor } = {},
    ) =>
      list<LeadDto>(
        await rpc(client, "list_leads", {
          p_tenant: tenantId,
          p_status: options.status ?? null,
          p_limit: options.limit ?? 50,
          p_after_created_at: options.after?.createdAt ?? null,
          p_after_id: options.after?.id ?? null,
        }),
      ),
    advanceLead: (leadId: string, status: string, reason?: string) =>
      rpc<void>(client, "advance_lead", {
        p_lead: leadId,
        p_status: status,
        p_reason: reason ?? null,
      }),
    winLead: (
      leadId: string,
      options: { title?: string; amountMinor?: number; currency?: string } = {},
    ) =>
      rpc<{ opportunityId: string; customerId: string; contactId: string }>(client, "win_lead", {
        p_lead: leadId,
        p_title: options.title ?? null,
        p_amount_minor: options.amountMinor ?? null,
        p_currency: options.currency ?? "USD",
      }),
    decideApproval: (requestId: string, approve: boolean, note?: string) =>
      rpc<void>(client, "decide_approval", {
        p_request: requestId,
        p_approve: approve,
        p_note: note ?? null,
      }),
    /** true when the contact of this conversation opted out of WhatsApp: no reply is drafted. Anything but a yes or a no fails closed. */
    isReplyBlocked: async (conversationId: string) => {
      const blocked = await rpc<unknown>(client, "whatsapp_reply_blocked", {
        p_conversation: conversationId,
      });
      if (typeof blocked !== "boolean") throw new BackendError("unavailable");
      return blocked;
    },
    requestCustomerReplyApproval: (
      conversationId: string,
      expectedInboundMessageId: string,
      text: string,
    ) =>
      rpc<string>(client, "request_customer_reply_approval", {
        p_conversation: conversationId,
        p_expected_inbound_message: expectedInboundMessageId,
        p_text: text,
      }),
    decideCustomerReplyApproval: (requestId: string, approve: boolean, note?: string) =>
      rpc<string>(client, "decide_customer_reply_approval", {
        p_request: requestId,
        p_approve: approve,
        p_note: note ?? null,
      }),

    // Clients
    listClients: async (
      tenantId: string,
      options: { search?: string; status?: string; limit?: number; after?: Cursor } = {},
    ) =>
      list<ClientDto>(
        await rpc(client, "list_clients", {
          p_tenant: tenantId,
          p_search: options.search ?? null,
          p_status: options.status ?? null,
          p_limit: options.limit ?? 50,
          p_after_created_at: options.after?.createdAt ?? null,
          p_after_id: options.after?.id ?? null,
        }),
      ),
    createClient: (
      tenantId: string,
      input: { name: string; email?: string; phone?: string; company?: string; notes?: string },
    ) =>
      rpc<string>(client, "create_client", {
        p_tenant: tenantId,
        p_name: input.name,
        p_email: input.email ?? null,
        p_phone: input.phone ?? null,
        p_organization: input.company ?? null,
        p_notes: input.notes ?? null,
      }),
    updateClient: (clientId: string, fields: Record<string, string>) =>
      rpc<void>(client, "update_client", { p_customer: clientId, p: fields }),
    eraseContact: (contactId: string) =>
      rpc<void>(client, "erase_contact", { p_contact: contactId }),

    // Conversations and messages
    startAssistantConversation: (tenantId: string, title?: string) =>
      rpc<string>(client, "start_assistant_conversation", {
        p_tenant: tenantId,
        p_title: title ?? null,
      }),
    deleteAssistantConversation: (conversationId: string) =>
      rpc<void>(client, "delete_assistant_conversation", { p_conversation: conversationId }),
    appendMessage: (
      conversationId: string,
      message: { direction: "in" | "out"; senderKind: "user" | "nex"; body: string },
    ) =>
      rpc<{ id: string; createdAt: string }>(client, "append_message", {
        p_conversation: conversationId,
        p_direction: message.direction,
        p_sender_kind: message.senderKind,
        p_content_type: "text",
        p_body: message.body,
      }),
    listConversations: async (tenantId: string, kind: "contact" | "assistant", limit = 50) =>
      list<ConversationDto>(
        await rpc(client, "list_conversations", {
          p_tenant: tenantId,
          p_kind: kind,
          p_limit: limit,
        }),
      ),
    listMessages: async (conversationId: string, limit = 100) =>
      list<MessageDto>(
        await rpc(client, "list_messages", { p_conversation: conversationId, p_limit: limit }),
      ),

    // Audits, dashboard, activity
    saveAssessment: (tenantId: string, payload: Record<string, unknown>) =>
      rpc<{ assessmentId: string; contactId: string }>(client, "save_assessment", {
        p_tenant: tenantId,
        p: payload,
      }),
    listAssessments: async (tenantId: string, limit = 20) =>
      list<AssessmentDto>(
        await rpc(client, "list_assessments", { p_tenant: tenantId, p_limit: limit }),
      ),
    dashboard: (tenantId: string) =>
      rpc<ServerDigest>(client, "dashboard_digest", { p_tenant: tenantId }),
    listActivity: async (tenantId: string, limit = 50, before?: string) =>
      list<ActivityDto>(
        await rpc(client, "list_activity", {
          p_tenant: tenantId,
          p_limit: limit,
          p_before: before ?? null,
        }),
      ),
  };
}

export type Backend = ReturnType<typeof createBackend>;
