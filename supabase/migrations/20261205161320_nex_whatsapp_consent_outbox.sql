-- NEX WhatsApp (ADR-0045): a persistent opt-out per company, no reply for an opted-out contact, and a server-only life cycle for the outbox with limited retries, idempotent
-- results and delivery states. It sends NOTHING: no consumer and no provider call exist. Draft for local development, not applied to any remote project.
-- Reversal (development only): drop the triggers and functions created here, drop table public.whatsapp_opt_outs, drop the added indexes, constraint and outbox columns.

-- ---------------------------------------------------------------------------
-- Opt-outs. One row per company and number, kept by a hash of the number so it survives the anonymization of the contact (erase_contact deletes the identities).
-- A phone number has little entropy: the hash is pseudonymization, not anonymity, and the row is personal data of the company that holds it.
-- There is deliberately NO function that lifts an opt-out: doing it needs a decision of its own.
-- ---------------------------------------------------------------------------
create table public.whatsapp_opt_outs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  recipient_hash text not null check (recipient_hash ~ '^[0-9a-f]{64}$'),
  -- the contact that asked, as it was then; no foreign key on purpose: the opt-out outlives it
  contact_id uuid,
  conversation_id uuid,
  source_message_id uuid,
  method text not null check (method in ('inbound_keyword', 'backfill')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, recipient_hash)
);
create index whatsapp_opt_outs_contact_idx on public.whatsapp_opt_outs (tenant_id, contact_id) where contact_id is not null;
alter table public.whatsapp_opt_outs enable row level security;
revoke all on table public.whatsapp_opt_outs from public, anon, authenticated, service_role;
grant select on table public.whatsapp_opt_outs to authenticated;
create policy whatsapp_opt_outs_select on public.whatsapp_opt_outs for select to authenticated using ((select private.is_member(tenant_id)));
create trigger whatsapp_opt_outs_append_only before update or delete on public.whatsapp_opt_outs for each row execute function private.reject_mutation();
create trigger whatsapp_opt_outs_audit after insert or delete on public.whatsapp_opt_outs for each row execute function private.audit_row('recipient_hash');

-- Only a WHOLE message that is one of these asks to stop: case, accents, punctuation and emoji are ignored; a sentence that merely contains a word does not count.
create function private.whatsapp_opt_out_keyword(p_body text)
returns boolean language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(translate(lower(coalesce(p_body, '')), 'áàäâéèëêíìïîóòöôúùüûñÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑ', 'aaaaeeeeiiiioooouuuunaaaaeeeeiiiioooouuuun'), '[^a-z0-9]+', ' ', 'g'))
    in ('stop', 'stopall', 'stop all', 'unsubscribe', 'cancel', 'end', 'quit', 'baja', 'dar de baja', 'darme de baja', 'quiero darme de baja', 'detener', 'salir', 'no mas mensajes')
$$;

create function private.whatsapp_recipient_hash(p_recipient text)
returns text language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_recipient, 'UTF8')), 'hex')
$$;

-- Opted out when the contact asked, or when any of its numbers (or the given recipient) did, even under an earlier contact record.
create function private.whatsapp_opted_out(p_tenant uuid, p_contact uuid, p_recipient text default null)
returns boolean language sql volatile security definer set search_path = '' as $$
  select exists (
    select 1 from public.whatsapp_opt_outs o
    where o.tenant_id = p_tenant and (
      o.contact_id = p_contact
      or o.recipient_hash = private.whatsapp_recipient_hash(p_recipient)
      or o.recipient_hash in (select private.whatsapp_recipient_hash(ci.value_normalized) from public.contact_identities ci
                              where ci.tenant_id = p_tenant and ci.contact_id = p_contact and ci.kind = 'whatsapp')
    )
  )
$$;

-- ---------------------------------------------------------------------------
-- Outbox life cycle
-- ---------------------------------------------------------------------------
alter table public.outbox_messages
  add column claim_token uuid,
  add column claimed_at timestamptz,
  add column lease_expires_at timestamptz,
  add column last_outcome text check (last_outcome in ('accepted', 'retry', 'rejected', 'unknown')),
  add column provider_message_id text check (char_length(provider_message_id) <= 300),
  add column updated_at timestamptz not null default now(),
  add constraint outbox_error_is_a_code check (error is null or error ~ '^[a-z0-9_]{1,80}$');
create unique index outbox_one_per_approval on public.outbox_messages (tenant_id, approval_request_id) where approval_request_id is not null;
create unique index outbox_provider_message on public.outbox_messages (integration_account_id, provider_message_id) where provider_message_id is not null;
create index outbox_lease_idx on public.outbox_messages (lease_expires_at) where status = 'sending';
create index outbox_conversation_idx on public.outbox_messages (tenant_id, conversation_id);
create trigger outbox_messages_touch_updated_at before update on public.outbox_messages for each row execute function private.touch_updated_at();
-- The audit keeps what changed and never the text, the number or the claim token.
create trigger outbox_messages_audit after insert or update or delete on public.outbox_messages for each row execute function private.audit_row('payload', 'claim_token');

create function private.whatsapp_mark_message(p_outbox public.outbox_messages, p_delivery text, p_error text, p_provider_message_id text default null)
returns void language sql security definer set search_path = '' as $$
  update public.messages set delivery_status = p_delivery, error_code = p_error, provider_message_id = coalesce(p_provider_message_id, provider_message_id)
  where tenant_id = p_outbox.tenant_id and conversation_id = p_outbox.conversation_id and approval_request_id = p_outbox.approval_request_id and direction = 'out'
$$;

-- One line in the action log per change of an outbox item: constant sentences and a code. Never the text of a message, a number or a token.
create function private.whatsapp_log_outbox(p_outbox public.outbox_messages, p_action text, p_summary text, p_code text default null)
returns void language sql security definer set search_path = '' as $$
  select private.log_action(p_outbox.tenant_id, p_action, 3::smallint, p_summary, p_code, null, null, null, p_outbox.conversation_id, p_outbox.approval_request_id, 'system')
$$;

create function private.whatsapp_close_outbox(p_id uuid, p_status text, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.outbox_messages;
begin
  update public.outbox_messages set status = p_status, error = p_code, lease_expires_at = null where id = p_id returning * into o;
  perform private.whatsapp_mark_message(o, 'failed', p_code);
  perform private.whatsapp_log_outbox(o, 'outbox.' || p_status, case p_status when 'cancelled' then 'Una respuesta en cola se canceló sin enviarse' else 'Una respuesta en cola quedó como fallida' end, p_code);
end; $$;

-- ---------------------------------------------------------------------------
-- Recording an opt-out and stopping what was waiting
-- ---------------------------------------------------------------------------
create function private.record_whatsapp_opt_out(p_tenant uuid, p_conversation uuid, p_message uuid, p_method text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.conversations; v_recipient text; v_added uuid; r record;
begin
  select conv.* into c from public.conversations conv
    join public.integration_accounts a on a.tenant_id = conv.tenant_id and a.id = conv.integration_account_id and a.provider = 'whatsapp'
    where conv.tenant_id = p_tenant and conv.id = p_conversation and conv.kind = 'contact';
  if c.id is null then return; end if;
  v_recipient := coalesce(
    case when c.external_thread_id ~ '^[0-9]{5,20}$' then c.external_thread_id end,
    (select ci.value_normalized from public.contact_identities ci where ci.tenant_id = p_tenant and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' order by ci.is_primary desc, ci.created_at desc limit 1));
  if v_recipient is null then return; end if;

  insert into public.whatsapp_opt_outs (tenant_id, recipient_hash, contact_id, conversation_id, source_message_id, method)
  values (p_tenant, private.whatsapp_recipient_hash(v_recipient), c.contact_id, c.id, p_message, p_method)
  on conflict (tenant_id, recipient_hash) do nothing returning id into v_added;
  if v_added is not null then
    insert into public.consent_records (tenant_id, contact_id, purpose, notice_version, status, integration_account_id, conversation_id, evidence)
    values (p_tenant, c.contact_id, 'whatsapp_optin', 'whatsapp-keyword-v1', 'withdrawn', c.integration_account_id, c.id, jsonb_build_object('method', p_method, 'messageId', p_message));
    perform private.log_action(p_tenant, 'consent.whatsapp_withdrawn', 3::smallint, 'El contacto pidió no recibir más mensajes de WhatsApp', null, c.contact_id, null, null, c.id, null, 'system');
  end if;

  -- Replies waiting for a decision expire. One being decided right now is skipped instead of waited for (that would deadlock with the decision): the decision then sees the
  -- new message and the opt-out, and the queue is checked again before anything could be claimed.
  for r in select ar.id from public.approval_requests ar join public.conversations conv on conv.tenant_id = ar.tenant_id and conv.id = ar.conversation_id
           where ar.tenant_id = p_tenant and conv.contact_id = c.contact_id and ar.kind = 'customer_reply' and ar.status = 'pending' for update of ar skip locked loop
    update public.approval_requests set status = 'expired', decided_at = now(), decision_note = 'El contacto pidió la baja' where id = r.id;
  end loop;
  -- Queued replies are cancelled. One already claimed is on its way and is left to report its result.
  for r in select o.id from public.outbox_messages o join public.conversations conv on conv.tenant_id = o.tenant_id and conv.id = o.conversation_id
           where o.tenant_id = p_tenant and conv.contact_id = c.contact_id and o.status = 'pending' for update of o skip locked loop
    perform private.whatsapp_close_outbox(r.id, 'cancelled', 'opted_out');
  end loop;
end; $$;

create function private.whatsapp_detect_opt_out()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.direction = 'in' and new.sender_kind = 'contact' and new.content_type = 'text' and private.whatsapp_opt_out_keyword(new.body) then
    perform private.record_whatsapp_opt_out(new.tenant_id, new.conversation_id, new.id, 'inbound_keyword');
  end if;
  return null;
end; $$;
create trigger messages_whatsapp_opt_out after insert on public.messages for each row execute function private.whatsapp_detect_opt_out();

-- No path may create, keep pending or approve a reply, or queue it, for a contact that opted out. Rejecting or expiring stays possible.
create function private.refuse_opted_out_reply()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_contact uuid;
begin
  select c.contact_id into v_contact from public.conversations c where c.tenant_id = new.tenant_id and c.id = new.conversation_id;
  if private.whatsapp_opted_out(new.tenant_id, v_contact, to_jsonb(new) -> 'payload' ->> 'to') then
    raise exception 'customer_opted_out' using errcode = '23514';
  end if;
  return new;
end; $$;
create trigger approval_requests_refuse_opted_out before insert or update on public.approval_requests
  for each row when (new.kind = 'customer_reply' and new.status in ('pending', 'approved', 'executed')) execute function private.refuse_opted_out_reply();
create trigger outbox_messages_refuse_opted_out before insert on public.outbox_messages
  for each row execute function private.refuse_opted_out_reply();

-- Lets the server refuse to DRAFT for a contact that opted out, including through an earlier contact record: a member of the company learns only yes or no.
create function public.whatsapp_reply_blocked(p_conversation uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare c public.conversations;
begin
  select * into c from public.conversations where id = p_conversation and kind = 'contact';
  if c.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  perform private.require_member(c.tenant_id);
  return private.whatsapp_opted_out(c.tenant_id, c.contact_id, case when c.external_thread_id ~ '^[0-9]{5,20}$' then c.external_thread_id end);
end; $$;
revoke execute on function public.whatsapp_reply_blocked(uuid) from public, anon, service_role;
grant execute on function public.whatsapp_reply_blocked(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Server-only functions for a future sender. At most five attempts. A result that is not known is NEVER retried automatically: the message may have left.
-- ---------------------------------------------------------------------------
create function public.claim_whatsapp_outbox(p_limit int default 10, p_lease_seconds int default 120)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.outbox_messages; c public.conversations; a public.integration_accounts; v_code text; v_token uuid; v_out jsonb := '[]'::jsonb;
begin
  if p_limit is null or p_limit not between 1 and 50 or p_lease_seconds is null or p_lease_seconds not between 30 and 600 then
    raise exception 'invalid claim' using errcode = '22023';
  end if;
  -- A sender that never reported back may or may not have delivered: it is closed for a person to review.
  for o in select * from public.outbox_messages where status = 'sending' and lease_expires_at <= now() order by lease_expires_at limit 100 for update skip locked loop
    update public.outbox_messages set last_outcome = 'unknown' where id = o.id;
    perform private.whatsapp_close_outbox(o.id, 'failed', 'outcome_unknown');
  end loop;

  for o in select ob.* from public.outbox_messages ob
           join public.integration_accounts ia on ia.tenant_id = ob.tenant_id and ia.id = ob.integration_account_id and ia.provider = 'whatsapp'
           where ob.status = 'pending' and ob.next_attempt_at <= now() order by ob.next_attempt_at, ob.id limit p_limit for update of ob skip locked loop
    select * into c from public.conversations where tenant_id = o.tenant_id and id = o.conversation_id;
    select * into a from public.integration_accounts where tenant_id = o.tenant_id and id = o.integration_account_id;
    v_code := case
      when private.whatsapp_opted_out(o.tenant_id, c.contact_id, o.payload ->> 'to') then 'opted_out'
      when c.status not in ('open', 'waiting') then 'conversation_unavailable'
      when c.window_expires_at is null or c.window_expires_at <= now() then 'window_expired'
      when a.status <> 'active' or a.external_account_id is null or not exists (select 1 from public.tenants t where t.id = o.tenant_id and t.status = 'active') then 'whatsapp_not_ready'
      when not exists (select 1 from public.contact_identities ci where ci.tenant_id = o.tenant_id and ci.contact_id = c.contact_id and ci.kind = 'whatsapp' and ci.value_normalized = o.payload ->> 'to') then 'recipient_changed'
      when o.attempts >= 5 then 'attempts_exhausted'
    end;
    if v_code is not null then
      perform private.whatsapp_close_outbox(o.id, case when v_code = 'attempts_exhausted' then 'failed' else 'cancelled' end, v_code);
      continue;
    end if;
    v_token := gen_random_uuid();
    update public.outbox_messages set status = 'sending', attempts = attempts + 1, claim_token = v_token, claimed_at = now(), lease_expires_at = now() + make_interval(secs => p_lease_seconds),
      last_outcome = null, error = null where id = o.id returning * into o;
    v_out := v_out || jsonb_build_array(jsonb_build_object('id', o.id, 'tenantId', o.tenant_id, 'integrationAccountId', o.integration_account_id, 'externalAccountId', a.external_account_id,
      'conversationId', o.conversation_id, 'attempt', o.attempts, 'idempotencyKey', o.idempotency_key, 'claimToken', v_token, 'payload', o.payload));
  end loop;
  return v_out;
end; $$;

-- The result of ONE claim. Reporting the same result again changes nothing. `accepted`: the provider took it. `retry`: it certainly did NOT take it and may later.
-- `rejected`: it will never take it. `unknown`: nobody can say.
create function public.complete_whatsapp_outbox(p_id uuid, p_claim_token uuid, p_outcome text, p_provider_message_id text default null, p_error_code text default null)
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
    perform private.whatsapp_close_outbox(o.id, 'failed', case p_outcome when 'retry' then 'attempts_exhausted' when 'unknown' then 'outcome_unknown' else p_error_code end);
    select * into o from public.outbox_messages where id = p_id;
  end if;
  return jsonb_build_object('status', o.status, 'attempts', o.attempts, 'duplicate', false);
end; $$;

-- A delivery notification of a message this outbox sent. The company comes from the inbound key, never from the notification. States only move forward.
create function public.record_whatsapp_delivery_status(p_key_hash text, p_provider_message_id text, p_status text, p_error_code text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare a public.integration_accounts; o public.outbox_messages; v_now text; v_rank constant text[] := array['queued', 'sent', 'delivered', 'read'];
begin
  if p_status is null or p_status not in ('sent', 'delivered', 'read', 'failed') or p_provider_message_id is null
    or (p_error_code is not null and p_error_code !~ '^[a-z0-9_]{1,80}$') then
    raise exception 'invalid delivery status' using errcode = '22023';
  end if;
  select * into a from public.integration_accounts where inbound_key_hash = p_key_hash and provider = 'whatsapp' and status = 'active';
  if a.id is null or not exists (select 1 from public.tenants t where t.id = a.tenant_id and t.status = 'active') then return 'rejected'; end if;
  select * into o from public.outbox_messages where tenant_id = a.tenant_id and integration_account_id = a.id and provider_message_id = p_provider_message_id for update;
  if o.id is null then return 'unknown'; end if;
  select m.delivery_status into v_now from public.messages m where m.tenant_id = o.tenant_id and m.conversation_id = o.conversation_id and m.approval_request_id = o.approval_request_id and m.direction = 'out' limit 1;
  if v_now is null or v_now = 'failed' then return 'ignored'; end if;
  if p_status = 'failed' then
    if v_now <> 'sent' then return 'ignored'; end if;
    perform private.whatsapp_close_outbox(o.id, 'failed', coalesce(p_error_code, 'delivery_failed'));
    return 'applied';
  end if;
  if array_position(v_rank, p_status) <= array_position(v_rank, v_now) then return 'ignored'; end if;
  perform private.whatsapp_mark_message(o, p_status, null);
  perform private.whatsapp_log_outbox(o, 'outbox.' || p_status, case p_status when 'sent' then 'WhatsApp informó una respuesta como enviada' when 'delivered' then 'WhatsApp informó una respuesta como entregada' else 'WhatsApp informó una respuesta como leída' end);
  return 'applied';
end; $$;

revoke execute on function private.whatsapp_opt_out_keyword(text), private.whatsapp_recipient_hash(text), private.whatsapp_opted_out(uuid, uuid, text),
  private.whatsapp_mark_message(public.outbox_messages, text, text, text), private.whatsapp_log_outbox(public.outbox_messages, text, text, text), private.whatsapp_close_outbox(uuid, text, text),
  private.record_whatsapp_opt_out(uuid, uuid, uuid, text), private.whatsapp_detect_opt_out(), private.refuse_opted_out_reply()
  from public, anon, authenticated, service_role;
revoke execute on function public.claim_whatsapp_outbox(int, int), public.complete_whatsapp_outbox(uuid, uuid, text, text, text), public.record_whatsapp_delivery_status(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.claim_whatsapp_outbox(int, int), public.complete_whatsapp_outbox(uuid, uuid, text, text, text), public.record_whatsapp_delivery_status(text, text, text, text)
  to service_role;

-- Opt-outs already received before this migration count too.
do $$
declare r record;
begin
  for r in select m.tenant_id, m.conversation_id, m.id from public.messages m
           where m.direction = 'in' and m.sender_kind = 'contact' and m.content_type = 'text' and private.whatsapp_opt_out_keyword(m.body) order by m.created_at, m.id loop
    perform private.record_whatsapp_opt_out(r.tenant_id, r.conversation_id, r.id, 'backfill');
  end loop;
end $$;
