-- Expose safe delivery state in the inbox and allow a new human approval only when the prior attempt is known not to have been accepted.
-- A timeout/lease expiry stays blocked: the provider may have delivered the reply.

create or replace function public.list_messages(p_conversation uuid, p_limit int default 100, p_before timestamptz default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare c public.conversations;
begin
  select * into c from public.conversations where id = p_conversation;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_member(c.tenant_id);
  if c.kind = 'assistant' and c.user_id is distinct from (select auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(m order by m ->> 'createdAt')
    from (
      select jsonb_build_object(
        'id', id,
        'createdAt', created_at,
        'direction', direction,
        'senderKind', sender_kind,
        'contentType', content_type,
        'body', body,
        'payload', payload,
        'deliveryStatus', delivery_status,
        -- only a WhatsApp reply of NEX: other approvals (a meeting request) also link their message to an approval
        'customerReply', is_reply,
        'errorCode', case when is_reply then error_code else null end
      ) as m
      from (
        select msg.*, exists (select 1 from public.approval_requests ar where ar.tenant_id = msg.tenant_id and ar.id = msg.approval_request_id and ar.kind = 'customer_reply') as is_reply
        from public.messages msg
      ) as listed
      where tenant_id = c.tenant_id and conversation_id = c.id and (p_before is null or created_at < p_before)
      order by created_at desc, id desc limit least(greatest(p_limit, 1), 200)
    ) q
  ), '[]'::jsonb);
end;
$$;

create or replace function public.request_customer_reply_approval(p_conversation uuid, p_expected_inbound_message uuid, p_text text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c public.conversations;
  a public.integration_accounts;
  latest_id uuid;
  latest_body text;
  recipient text;
  existing public.approval_requests;
  proposal_count int;
  new_id uuid;
begin
  select * into c from public.conversations where id = p_conversation for update;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_write(c.tenant_id);
  if c.kind <> 'contact' or c.status <> 'open' then raise exception 'conversation_unavailable' using errcode = '23514'; end if;
  if p_text is null or char_length(btrim(p_text)) not between 1 and 1200 then raise exception 'invalid reply text' using errcode = '22023'; end if;
  select * into a from public.integration_accounts where id = c.integration_account_id and tenant_id = c.tenant_id and category = 'conversation' and provider = 'whatsapp' and status = 'active' and external_account_id is not null;
  if a.id is null then raise exception 'whatsapp_not_ready' using errcode = '23514'; end if;
  if c.window_expires_at is null or c.window_expires_at <= now() then raise exception 'whatsapp_window_expired' using errcode = '23514'; end if;
  select m.id, m.body into latest_id, latest_body from public.messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.direction = 'in' and m.sender_kind = 'contact' and m.content_type = 'text' order by m.created_at desc, m.id desc limit 1;
  if latest_id is distinct from p_expected_inbound_message then raise exception 'customer_message_changed' using errcode = '23514'; end if;
  if lower(btrim(coalesce(latest_body, ''))) in ('stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'baja', 'detener', 'salir') then raise exception 'customer_opted_out' using errcode = '23514'; end if;
  if private.whatsapp_opted_out(c.tenant_id, c.contact_id, case when c.external_thread_id ~ '^[0-9]{5,20}$' then c.external_thread_id end) then
    raise exception 'customer_opted_out' using errcode = '23514';
  end if;
  select ci.value_normalized into recipient from public.contact_identities ci where ci.tenant_id = c.tenant_id and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' and ci.provider = 'whatsapp' order by ci.is_primary desc, ci.created_at desc limit 1;
  if recipient is null or recipient !~ '^[0-9]{5,20}$' then raise exception 'whatsapp_recipient_missing' using errcode = '23514'; end if;

  -- Every earlier proposal for this message counts, whatever its order. A pending one is edited in place.
  select * into existing from public.approval_requests r
  where r.tenant_id = c.tenant_id and r.conversation_id = c.id and r.kind = 'customer_reply' and r.status = 'pending'
    and r.draft ->> 'expectedInboundMessageId' = p_expected_inbound_message::text
  order by r.created_at desc limit 1 for update;
  if existing.id is not null then
    update public.approval_requests set draft = jsonb_build_object('text', btrim(p_text), 'expectedInboundMessageId', latest_id, 'integrationAccountId', a.id, 'recipient', recipient), updated_at = now(), expires_at = least(c.window_expires_at, now() + interval '15 minutes') where id = existing.id;
    return existing.id;
  end if;
  -- a rejection by a person is final for this message
  if exists (select 1 from public.approval_requests r where r.tenant_id = c.tenant_id and r.conversation_id = c.id and r.kind = 'customer_reply'
             and r.draft ->> 'expectedInboundMessageId' = p_expected_inbound_message::text and r.status not in ('expired', 'approved')) then
    raise exception 'reply_already_decided' using errcode = '23505';
  end if;
  -- EVERY reply already approved for this message must be a confirmed non-send: refused or retried to exhaustion by the provider, or cancelled before leaving.
  -- Queued, being sent, accepted, unknown, failed after acceptance or cancelled by an opt-out all block.
  if exists (select 1 from public.approval_requests r
             left join public.outbox_messages o on o.tenant_id = r.tenant_id and o.approval_request_id = r.id
             where r.tenant_id = c.tenant_id and r.conversation_id = c.id and r.kind = 'customer_reply'
               and r.draft ->> 'expectedInboundMessageId' = p_expected_inbound_message::text and r.status = 'approved'
               and coalesce((o.status = 'failed' and o.last_outcome in ('rejected', 'retry'))
                         or (o.status = 'cancelled' and o.error in ('conversation_unavailable', 'window_expired', 'whatsapp_not_ready', 'recipient_changed')), false) is false) then
    raise exception 'reply_already_decided' using errcode = '23505';
  end if;
  -- at most four queued replies to one message (the first and three more); proposals that expired without being queued do not count
  select count(*) into proposal_count from public.approval_requests r
  where r.tenant_id = c.tenant_id and r.conversation_id = c.id and r.kind = 'customer_reply'
    and r.draft ->> 'expectedInboundMessageId' = p_expected_inbound_message::text and r.status = 'approved';
  if proposal_count >= 4 then raise exception 'reply_retry_limit' using errcode = '23514'; end if;

  insert into public.approval_requests (tenant_id, kind, conversation_id, draft, requested_by_actor_type, requested_by_actor_id, expires_at)
  values (c.tenant_id, 'customer_reply', c.id, jsonb_build_object('text', btrim(p_text), 'expectedInboundMessageId', latest_id, 'integrationAccountId', a.id, 'recipient', recipient), 'user', (select auth.uid()), least(c.window_expires_at, now() + interval '15 minutes'))
  returning id into new_id;
  return new_id;
end; $$;

create or replace function public.decide_customer_reply_approval(p_request uuid, p_approve boolean, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.approval_requests; c public.conversations; a public.integration_accounts; latest_id uuid; latest_body text; recipient text; queued_id uuid;
begin
  select * into r from public.approval_requests where id = p_request and kind = 'customer_reply';
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_admin(r.tenant_id);
  -- the conversation first and the approval after it, the same order as a proposal and an incoming message: the other order deadlocks against an edit of the proposal
  select * into c from public.conversations where id = r.conversation_id and tenant_id = r.tenant_id for update;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  select * into r from public.approval_requests where id = p_request and kind = 'customer_reply' for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'already decided' using errcode = '23514'; end if;
  if not p_approve then
    update public.approval_requests set status = 'rejected', decided_by = (select auth.uid()), decided_at = now(), decision_note = left(p_note, 500) where id = r.id;
    perform private.log_action(r.tenant_id, 'approval.rejected', 3::smallint, 'El administrador rechazó una respuesta de NEX', p_note, c.contact_id, null, null, c.id, r.id);
    return 'rejected';
  end if;
  if c.kind <> 'contact' or c.status <> 'open' or c.window_expires_at is null or c.window_expires_at <= now() or r.expires_at is null or r.expires_at <= now() then
    update public.approval_requests set status = 'expired', decided_by = (select auth.uid()), decided_at = now(), decision_note = 'La conversación o ventana expiró' where id = r.id;
    return 'expired';
  end if;
  select m.id, m.body into latest_id, latest_body from public.messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.direction = 'in' and m.sender_kind = 'contact' and m.content_type = 'text' order by m.created_at desc, m.id desc limit 1;
  if latest_id::text is distinct from r.draft ->> 'expectedInboundMessageId' then raise exception 'customer_message_changed' using errcode = '23514'; end if;
  if lower(btrim(coalesce(latest_body, ''))) in ('stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'baja', 'detener', 'salir') then raise exception 'customer_opted_out' using errcode = '23514'; end if;
  if private.whatsapp_opted_out(r.tenant_id, c.contact_id, case when c.external_thread_id ~ '^[0-9]{5,20}$' then c.external_thread_id end) then raise exception 'customer_opted_out' using errcode = '23514'; end if;
  select * into a from public.integration_accounts where id = c.integration_account_id and tenant_id = c.tenant_id and category = 'conversation' and provider = 'whatsapp' and status = 'active' and external_account_id is not null;
  if a.id is null or a.id::text is distinct from r.draft ->> 'integrationAccountId' then raise exception 'whatsapp_not_ready' using errcode = '23514'; end if;
  select ci.value_normalized into recipient from public.contact_identities ci where ci.tenant_id = c.tenant_id and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' and ci.provider = 'whatsapp' order by ci.is_primary desc, ci.created_at desc limit 1;
  if recipient is null or recipient !~ '^[0-9]{5,20}$' or recipient is distinct from r.draft ->> 'recipient' then raise exception 'whatsapp_recipient_changed' using errcode = '23514'; end if;
  if char_length(coalesce(r.draft ->> 'text', '')) not between 1 and 1200 then raise exception 'invalid reply text' using errcode = '22023'; end if;
  update public.approval_requests set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_note = left(p_note, 500) where id = r.id;
  insert into public.messages (tenant_id, conversation_id, direction, sender_kind, content_type, body, payload, delivery_status, approval_request_id)
  values (r.tenant_id, c.id, 'out', 'nex', 'text', r.draft ->> 'text', jsonb_build_object('provider', 'whatsapp', 'status', 'approved_queued_not_sent'), 'queued', r.id) returning id into queued_id;
  insert into public.outbox_messages (tenant_id, integration_account_id, conversation_id, payload, idempotency_key, approval_request_id)
  values (r.tenant_id, a.id, c.id, jsonb_build_object('messaging_product', 'whatsapp', 'to', recipient, 'type', 'text', 'text', jsonb_build_object('body', r.draft ->> 'text'), 'messageId', queued_id), 'whatsapp:approval:' || r.id::text, r.id);
  update public.conversations set last_message_at = now(), updated_at = now() where id = c.id;
  perform private.log_action(r.tenant_id, 'approval.approved', 3::smallint, 'Respuesta de NEX aprobada; cola creada, no enviada', p_note, c.contact_id, null, null, c.id, r.id);
  return 'approved_queued_not_sent';
end; $$;

-- A confirmed rejection is stored as `provider_rejected`, the code the inbox reads as "certainly not sent"; any other code would read as unconfirmed. The grants of the
-- function are kept by `create or replace`.
create or replace function public.complete_whatsapp_outbox(p_id uuid, p_claim_token uuid, p_outcome text, p_provider_message_id text default null, p_error_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.outbox_messages; v_late boolean;
begin
  if p_outcome is null or p_outcome not in ('accepted', 'retry', 'rejected', 'unknown')
    or (p_outcome = 'accepted' and (p_provider_message_id is null or char_length(p_provider_message_id) > 300 or p_provider_message_id !~ '^[A-Za-z0-9._=+/:-]+$' or p_error_code is not null))
    or (p_outcome <> 'accepted' and (p_provider_message_id is not null or p_error_code is null or p_error_code !~ '^[a-z0-9_]{1,80}$')) then
    raise exception 'invalid result' using errcode = '22023';
  end if;
  select * into o from public.outbox_messages where id = p_id for update;
  if o.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if p_claim_token is null or o.claim_token is distinct from p_claim_token then raise exception 'stale_claim' using errcode = '23514'; end if;

  -- an acceptance that arrives after the lease ran out is the truth about a message that did leave: it is kept
  v_late := p_outcome = 'accepted' and o.status = 'failed' and o.error = 'outcome_unknown';
  if o.status <> 'sending' and not v_late then
    if o.last_outcome = p_outcome and (p_outcome <> 'accepted' or o.provider_message_id = p_provider_message_id) then
      return jsonb_build_object('status', o.status, 'attempts', o.attempts, 'duplicate', true);
    end if;
    raise exception 'stale_claim' using errcode = '23514';
  end if;

  if p_outcome = 'accepted' then
    update public.outbox_messages set status = 'sent', sent_at = now(), provider_message_id = p_provider_message_id, last_outcome = p_outcome, error = null, lease_expires_at = null where id = o.id returning * into o;
    perform private.whatsapp_mark_message(o, 'sent', null, p_provider_message_id);
    perform private.whatsapp_log_outbox(o, 'outbox.sent', 'El proveedor aceptó una respuesta aprobada');
  elsif p_outcome = 'retry' and o.attempts < 5 then
    update public.outbox_messages set status = 'pending', last_outcome = p_outcome, error = p_error_code, lease_expires_at = null,
      next_attempt_at = now() + (array[interval '1 minute', interval '5 minutes', interval '15 minutes', interval '60 minutes'])[greatest(o.attempts, 1)] where id = o.id returning * into o;
    perform private.whatsapp_log_outbox(o, 'outbox.retry', 'Un intento de envío no se completó; queda programado otro', p_error_code);
  else
    update public.outbox_messages set last_outcome = p_outcome where id = o.id;
    perform private.whatsapp_close_outbox(o.id, 'failed', case p_outcome when 'retry' then 'attempts_exhausted' when 'unknown' then 'outcome_unknown' else 'provider_rejected' end);
    select * into o from public.outbox_messages where id = p_id;
    -- the provider's own code is kept for review
    if p_outcome = 'rejected' then perform private.whatsapp_log_outbox(o, 'outbox.rejected', 'El proveedor rechazó una respuesta aprobada', p_error_code); end if;
  end if;
  return jsonb_build_object('status', o.status, 'attempts', o.attempts, 'duplicate', false);
end; $$;
