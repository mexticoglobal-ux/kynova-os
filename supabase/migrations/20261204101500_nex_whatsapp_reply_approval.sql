-- NEX WhatsApp replies: approval creates an outbox item; nothing is dispatched by this migration.
-- Reversal (development only): drop the new functions, then remove the added approval kind.

alter table public.approval_requests drop constraint approval_requests_kind_check;
alter table public.approval_requests add constraint approval_requests_kind_check
  check (kind in ('meeting_request', 'first_message', 'opportunity', 'customer_conversion', 'payment_link', 'customer_reply'));

-- Contact messages are written by the signed webhook or the approved reply flow, never by a generic RPC.
create or replace function public.append_message(p_conversation uuid, p_direction text, p_sender_kind text, p_content_type text, p_body text, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c public.conversations; v_id uuid; v_at timestamptz := now();
begin
  select * into c from public.conversations where id = p_conversation;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if c.kind <> 'assistant' then raise exception 'contact messages require an approved channel flow' using errcode = '42501'; end if;
  perform private.require_write(c.tenant_id);
  if c.user_id is distinct from (select auth.uid()) then raise exception 'forbidden' using errcode = '42501'; end if;
  if not ((p_direction = 'in' and p_sender_kind = 'user') or (p_direction = 'out' and p_sender_kind = 'nex')) then raise exception 'invalid assistant message actor' using errcode = '22023'; end if;
  if p_content_type not in ('text', 'choice', 'template', 'media', 'event') or char_length(coalesce(p_body, '')) > 8000 then raise exception 'invalid message' using errcode = '22023'; end if;
  insert into public.messages (tenant_id, conversation_id, created_at, owner_user_id, direction, sender_kind, sender_user_id, content_type, body, payload)
  values (c.tenant_id, c.id, v_at, c.user_id, p_direction, p_sender_kind, case when p_sender_kind = 'user' then (select auth.uid()) end, p_content_type, p_body, coalesce(p_payload, '{}'::jsonb)) returning id into v_id;
  update public.conversations set last_message_at = v_at, last_inbound_at = case when p_direction = 'in' then v_at else last_inbound_at end,
    title = case when title = 'Conversación con NEX' and p_direction = 'in' then left(p_body, 80) else title end where id = c.id;
  return jsonb_build_object('id', v_id, 'createdAt', v_at);
end; $$;

create function public.request_customer_reply_approval(p_conversation uuid, p_expected_inbound_message uuid, p_text text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.conversations; a public.integration_accounts; latest_id uuid; latest_body text; recipient text; existing public.approval_requests; new_id uuid;
begin
  select * into c from public.conversations where id = p_conversation for update;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  -- Writers may prepare a reply for review; only an administrator can approve it below.
  perform private.require_write(c.tenant_id);
  if c.kind <> 'contact' or c.status <> 'open' then raise exception 'conversation_unavailable' using errcode = '23514'; end if;
  if p_text is null or char_length(btrim(p_text)) not between 1 and 1200 then raise exception 'invalid reply text' using errcode = '22023'; end if;
  select * into a from public.integration_accounts where id = c.integration_account_id and tenant_id = c.tenant_id and category = 'conversation' and provider = 'whatsapp' and status = 'active' and external_account_id is not null;
  if a.id is null then raise exception 'whatsapp_not_ready' using errcode = '23514'; end if;
  if c.window_expires_at is null or c.window_expires_at <= now() then raise exception 'whatsapp_window_expired' using errcode = '23514'; end if;
  select m.id, m.body into latest_id, latest_body from public.messages m where m.tenant_id = c.tenant_id and m.conversation_id = c.id and m.direction = 'in' and m.sender_kind = 'contact' and m.content_type = 'text' order by m.created_at desc, m.id desc limit 1;
  if latest_id is distinct from p_expected_inbound_message then raise exception 'customer_message_changed' using errcode = '23514'; end if;
  if lower(btrim(coalesce(latest_body, ''))) in ('stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit', 'baja', 'detener', 'salir') then raise exception 'customer_opted_out' using errcode = '23514'; end if;
  select ci.value_normalized into recipient from public.contact_identities ci where ci.tenant_id = c.tenant_id and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' and ci.provider = 'whatsapp' order by ci.is_primary desc, ci.created_at desc limit 1;
  if recipient is null or recipient !~ '^[0-9]{5,20}$' then raise exception 'whatsapp_recipient_missing' using errcode = '23514'; end if;
  select * into existing from public.approval_requests r where r.tenant_id = c.tenant_id and r.conversation_id = c.id and r.kind = 'customer_reply' and r.draft ->> 'expectedInboundMessageId' = p_expected_inbound_message::text order by r.created_at desc limit 1 for update;
  if existing.id is not null then
    if existing.status = 'pending' then
      update public.approval_requests set draft = jsonb_build_object('text', btrim(p_text), 'expectedInboundMessageId', latest_id, 'integrationAccountId', a.id, 'recipient', recipient), updated_at = now(), expires_at = least(c.window_expires_at, now() + interval '15 minutes') where id = existing.id;
      return existing.id;
    end if;
    if existing.status <> 'expired' then raise exception 'reply_already_decided' using errcode = '23505'; end if;
  end if;
  insert into public.approval_requests (tenant_id, kind, conversation_id, draft, requested_by_actor_type, requested_by_actor_id, expires_at)
  values (c.tenant_id, 'customer_reply', c.id, jsonb_build_object('text', btrim(p_text), 'expectedInboundMessageId', latest_id, 'integrationAccountId', a.id, 'recipient', recipient), 'user', (select auth.uid()), least(c.window_expires_at, now() + interval '15 minutes')) returning id into new_id;
  return new_id;
end; $$;

create function public.decide_customer_reply_approval(p_request uuid, p_approve boolean, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.approval_requests; c public.conversations; a public.integration_accounts; latest_id uuid; latest_body text; recipient text; queued_id uuid;
begin
  select * into r from public.approval_requests where id = p_request and kind = 'customer_reply' for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_admin(r.tenant_id);
  if r.status <> 'pending' then raise exception 'already decided' using errcode = '23514'; end if;
  select * into c from public.conversations where id = r.conversation_id and tenant_id = r.tenant_id for update;
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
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
  select * into a from public.integration_accounts where id = c.integration_account_id and tenant_id = c.tenant_id and category = 'conversation' and provider = 'whatsapp' and status = 'active' and external_account_id is not null;
  if a.id is null or a.id::text is distinct from r.draft ->> 'integrationAccountId' then raise exception 'whatsapp_not_ready' using errcode = '23514'; end if;
  select ci.value_normalized into recipient from public.contact_identities ci where ci.tenant_id = c.tenant_id and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' and ci.provider = 'whatsapp' order by ci.is_primary desc, ci.created_at desc limit 1;
  if recipient is null or recipient !~ '^[0-9]{5,20}$' or recipient is distinct from r.draft ->> 'recipient' then raise exception 'whatsapp_recipient_changed' using errcode = '23514'; end if;
  if char_length(coalesce(r.draft ->> 'text', '')) not between 1 and 1200 then raise exception 'invalid reply text' using errcode = '22023'; end if;
  update public.approval_requests set status = 'approved', decided_by = (select auth.uid()), decided_at = now(), decision_note = left(p_note, 500) where id = r.id;
  insert into public.messages (tenant_id, conversation_id, direction, sender_kind, content_type, body, payload, delivery_status, approval_request_id)
  values (r.tenant_id, c.id, 'out', 'nex', 'text', r.draft ->> 'text', jsonb_build_object('provider', 'whatsapp', 'status', 'approved_queued_not_sent'), 'queued', r.id) returning id into queued_id;
  insert into public.outbox_messages (tenant_id, integration_account_id, conversation_id, payload, idempotency_key, approval_request_id)
  values (r.tenant_id, a.id, c.id, jsonb_build_object('messaging_product', 'whatsapp', 'to', recipient, 'type', 'text', 'text', jsonb_build_object('body', r.draft ->> 'text'), 'messageId', queued_id), 'whatsapp:' || c.id::text || ':' || latest_id::text, r.id);
  update public.conversations set last_message_at = now(), updated_at = now() where id = c.id;
  perform private.log_action(r.tenant_id, 'approval.approved', 3::smallint, 'Respuesta de NEX aprobada; cola creada, no enviada', p_note, c.contact_id, null, null, c.id, r.id);
  return 'approved_queued_not_sent';
end; $$;

-- Prevent the generic decision RPC from approving a reply without atomically queueing it.
create or replace function public.decide_approval(p_request uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.approval_requests; l public.leads;
begin
  select * into a from public.approval_requests where id = p_request for update;
  if a.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_admin(a.tenant_id);
  if a.kind = 'customer_reply' then raise exception 'use_customer_reply_approval' using errcode = '22023'; end if;
  if a.status <> 'pending' then raise exception 'already decided' using errcode = '23514'; end if;
  update public.approval_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = (select auth.uid()), decided_at = now(), decision_note = left(p_note, 500) where id = a.id;
  select * into l from public.leads where id = a.lead_id;
  if p_approve and a.kind = 'meeting_request' and l.id is not null then
    if a.conversation_id is not null then
      insert into public.messages (tenant_id, conversation_id, direction, sender_kind, content_type, body, delivery_status, approval_request_id) values (a.tenant_id, a.conversation_id, 'out', 'nex', 'text', a.draft ->> 'text', 'queued', a.id);
    end if;
    insert into public.activities (tenant_id, contact_id, lead_id, kind, subject, body, actor_type) values (a.tenant_id, l.contact_id, l.id, 'meeting', 'Solicitud de reunión aprobada', a.draft ->> 'text', 'user');
    update public.leads set status = 'working', next_action_text = 'Esperar la respuesta del prospecto y confirmar la fecha', next_action_at = now() + interval '3 days' where id = l.id;
  end if;
  perform private.log_action(a.tenant_id, 'approval.' || case when p_approve then 'approved' else 'rejected' end, 3::smallint,
    'El propietario ' || case when p_approve then 'aprobó' else 'rechazó' end || ' una solicitud preparada por NEX', p_note, l.contact_id, a.lead_id, null, a.conversation_id, a.id);
end; $$;

revoke execute on function public.request_customer_reply_approval(uuid, uuid, text), public.decide_customer_reply_approval(uuid, boolean, text) from public, anon, service_role;
grant execute on function public.request_customer_reply_approval(uuid, uuid, text), public.decide_customer_reply_approval(uuid, boolean, text) to authenticated;
