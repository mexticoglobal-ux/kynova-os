-- NEX WhatsApp replies (ADR-0045): approval, persistent opt-out per company, outbox claims, limited retries, idempotent results, delivery states, isolation and what the logs keep.
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/tests/whatsapp_replies.sql   (after 00_bootstrap.sql and every migration). Fictitious data only; nothing is sent anywhere.
-- Actors: O owns T1; M is a member of T1; X owns T2.

create function pg_temp.as_user(uid uuid)
returns void language plpgsql as $$
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid)::text, true);
end $$;
create function pg_temp.state_of(stmt text)
returns text language plpgsql as $$
begin
  execute stmt;
  return '00000';
exception when others then
  return sqlstate;
end $$;
create function pg_temp.expect(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
end $$;
grant execute on function pg_temp.as_user(uuid), pg_temp.state_of(text), pg_temp.expect(boolean, text) to authenticated, service_role;

insert into auth.users (id, email) values
  ('70000000-0000-4000-8000-000000000001', 'wa-o@example.test'),
  ('70000000-0000-4000-8000-000000000002', 'wa-m@example.test'),
  ('70000000-0000-4000-8000-000000000004', 'wa-x@example.test');
insert into public.tenants (id, name) values
  ('70000000-0000-4000-8000-0000000000b1', 'WhatsApp Uno'), ('70000000-0000-4000-8000-0000000000b2', 'WhatsApp Dos');
insert into public.memberships (user_id, tenant_id, role) values
  ('70000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-0000000000b1', 'owner'),
  ('70000000-0000-4000-8000-000000000002', '70000000-0000-4000-8000-0000000000b1', 'member'),
  ('70000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-0000000000b2', 'owner');
insert into public.integration_accounts (tenant_id, category, provider, display_name, status, external_account_id, inbound_key_hash) values
  ('70000000-0000-4000-8000-0000000000b1', 'conversation', 'whatsapp', 'WA Uno', 'active', '700000000001', 'wa-key-t1'),
  ('70000000-0000-4000-8000-0000000000b2', 'conversation', 'whatsapp', 'WA Dos', 'active', '700000000002', 'wa-key-t2');

-- a customer writes (the signed webhook's database function, as the server)
create function pg_temp.inbound(p_company int, p_event text, p_number text, p_text text)
returns text language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.ingest_inbound_event('wa-key-t' || p_company, 'whatsapp', p_event, true, jsonb_build_object(
    'provider', 'whatsapp', 'externalEventId', p_event, 'externalThreadId', p_number, 'sender', jsonb_build_object('kind', 'whatsapp', 'providerScopedId', p_number),
    'content', jsonb_build_object('type', 'text', 'text', p_text), 'businessPhoneNumberId', '70000000000' || p_company));
  reset role;
  return r ->> 'status';
end $$;
create function pg_temp.conv(p_company int, p_number text)
returns uuid language sql as $$
  select id from public.conversations where tenant_id = ('70000000-0000-4000-8000-0000000000b' || p_company)::uuid and external_thread_id = p_number order by started_at desc, id desc limit 1
$$;
create function pg_temp.last_in(p_conv uuid)
returns uuid language sql as $$
  select id from public.messages where conversation_id = p_conv and direction = 'in' order by created_at desc, id desc limit 1
$$;
-- A few isolation assertions call this helper after switching to `authenticated`.
grant execute on function pg_temp.last_in(uuid) to authenticated, service_role;
create function pg_temp.ask(p_conv uuid, p_text text, p_user text default '70000000-0000-4000-8000-000000000002')
returns uuid language plpgsql as $$
declare r uuid; m uuid := pg_temp.last_in(p_conv);
begin
  perform pg_temp.as_user(p_user::uuid);
  r := public.request_customer_reply_approval(p_conv, m, p_text);
  reset role;
  return r;
end $$;
create function pg_temp.decide(p_request uuid, p_user text default '70000000-0000-4000-8000-000000000001')
returns text language plpgsql as $$
declare r text;
begin
  perform pg_temp.as_user(p_user::uuid);
  r := public.decide_customer_reply_approval(p_request, true, null);
  reset role;
  return r;
end $$;
create function pg_temp.queued(p_number text, p_text text)
returns uuid language plpgsql as $$
declare r uuid := pg_temp.ask(pg_temp.conv(1, p_number), p_text);
begin
  perform pg_temp.decide(r);
  return (select id from public.outbox_messages where approval_request_id = r);
end $$;
create function pg_temp.claim()
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.claim_whatsapp_outbox(50, 60);
  reset role;
  return r;
end $$;
create function pg_temp.token(p_id uuid) returns uuid language sql as $$ select claim_token from public.outbox_messages where id = p_id $$;
create function pg_temp.done(p_id uuid, p_token uuid, p_outcome text, p_provider text default null, p_code text default null)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.complete_whatsapp_outbox(p_id, p_token, p_outcome, p_provider, p_code);
  reset role;
  return r;
end $$;
create function pg_temp.delivery(p_key text, p_provider text, p_status text)
returns text language plpgsql as $$
declare r text;
begin
  set local role service_role;
  r := public.record_whatsapp_delivery_status(p_key, p_provider, p_status, null);
  reset role;
  return r;
end $$;
create function pg_temp.item(p_id uuid) returns public.outbox_messages language sql as $$ select * from public.outbox_messages where id = p_id $$;
create function pg_temp.reply_of(p_id uuid) returns public.messages language sql as $$
  select m.* from public.messages m join public.outbox_messages o on o.approval_request_id = m.approval_request_id where o.id = p_id and m.direction = 'out'
$$;

-- ---------------------------------------------------------------- privileges and the keyword rule
do $$
declare f text; w text;
begin
  foreach f in array array['public.claim_whatsapp_outbox(integer, integer)', 'public.complete_whatsapp_outbox(uuid, uuid, text, text, text)', 'public.record_whatsapp_delivery_status(text, text, text, text)'] loop
    perform pg_temp.expect(has_function_privilege('service_role', f, 'execute') and not has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute'), f || ' must be server only');
  end loop;
  perform pg_temp.expect(not exists (select 1 from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname like '%whatsapp%'
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))), 'a private WhatsApp function is reachable');
  perform pg_temp.expect((select relrowsecurity from pg_class where oid = 'public.whatsapp_opt_outs'::regclass), 'opt-outs without RLS');
  perform pg_temp.expect(not has_table_privilege('authenticated', 'public.whatsapp_opt_outs', 'insert') and not has_table_privilege('authenticated', 'public.whatsapp_opt_outs', 'delete')
    and not has_table_privilege('service_role', 'public.whatsapp_opt_outs', 'select') and not has_table_privilege('anon', 'public.whatsapp_opt_outs', 'select'), 'opt-out privileges are too wide');
  foreach w in array array['stop', ' STOP ', '¡Baja!', 'Dar de baja.', 'No más mensajes', 'DETENER 🙏', 'stop all', 'salir'] loop
    perform pg_temp.expect(private.whatsapp_opt_out_keyword(w), 'should opt out: ' || w);
  end loop;
  foreach w in array array['', 'La presión está baja', 'quiero salir mañana', '¿Puedo cancelar mi cita?', 'detenerse', 'non stop', 'hola'] loop
    perform pg_temp.expect(not private.whatsapp_opt_out_keyword(w), 'should not opt out: ' || w);
  end loop;
end $$;

-- ---------------------------------------------------------------- approval: roles, one queue item per approval, nothing sent
select pg_temp.expect(pg_temp.inbound(1, 'wa-a-1', '50670000001', 'TEXTO-CLIENTE-SECRETO horario') = 'accepted', 'inbound A');
do $$
declare r uuid; c uuid := pg_temp.conv(1, '50670000001'); n int;
begin
  r := pg_temp.ask(c, 'TEXTO-RESPUESTA-SECRETO abrimos a las nueve');
  perform set_config('test.req_a', r::text, false);
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000002');
  perform pg_temp.expect(pg_temp.state_of(format('select public.decide_customer_reply_approval(%L, true)', r)) = '42501', 'a member must not approve');
  reset role;
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000004');
  perform pg_temp.expect(pg_temp.state_of(format('select public.decide_customer_reply_approval(%L, true)', r)) = '42501', 'another company must not approve');
  perform pg_temp.expect(pg_temp.state_of(format('select public.request_customer_reply_approval(%L, %L, ''x'')', c, pg_temp.last_in(c))) = '42501', 'another company must not propose');
  reset role;
  perform pg_temp.expect(pg_temp.decide(r) = 'approved_queued_not_sent', 'the owner approves');
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000001');
  perform pg_temp.expect(pg_temp.state_of(format('select public.decide_customer_reply_approval(%L, true)', r)) = '23514', 'a second approval must be refused');
  reset role;
  select count(*) into n from public.outbox_messages where approval_request_id = r;
  perform pg_temp.expect(n = 1, 'exactly one queue item per approval');
  perform pg_temp.expect(pg_temp.state_of(format('insert into public.outbox_messages (tenant_id, integration_account_id, conversation_id, payload, idempotency_key, approval_request_id) select tenant_id, integration_account_id, conversation_id, payload, ''otra-llave'', approval_request_id from public.outbox_messages where approval_request_id = %L', r)) = '23505', 'a duplicate queue item for the same approval');
  perform pg_temp.expect((select delivery_status from public.messages where approval_request_id = r) = 'queued', 'queued, not sent');
end $$;

-- ---------------------------------------------------------------- opt-out: persistent, per company, stops what was waiting
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-1', '50670000002', 'Hola') = 'accepted', 'inbound B in T1');
select pg_temp.expect(pg_temp.inbound(2, 'wa-b-1', '50670000002', 'Hola') = 'accepted', 'the same number in T2');
select set_config('test.out_b', pg_temp.queued('50670000002', 'Respuesta en cola')::text, false);
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-2', '50670000002', 'Otra consulta') = 'accepted', 'inbound B 2');
select set_config('test.req_b', pg_temp.ask(pg_temp.conv(1, '50670000002'), 'Respuesta pendiente')::text, false);
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-3', '50670000002', '¡BAJA!') = 'accepted', 'B asks to stop');
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-3', '50670000002', '¡BAJA!') = 'duplicate', 'the same notification again');
do $$
declare t1 uuid := '70000000-0000-4000-8000-0000000000b1'; c uuid := pg_temp.conv(1, '50670000002'); n int;
begin
  perform pg_temp.expect((select count(*) from public.whatsapp_opt_outs where tenant_id = t1) = 1, 'one opt-out for T1');
  perform pg_temp.expect((select count(*) from public.consent_records where tenant_id = t1 and purpose = 'whatsapp_optin' and status = 'withdrawn') = 1, 'one withdrawal in the consent history');
  perform pg_temp.expect((select status from public.approval_requests where id = current_setting('test.req_b')::uuid) = 'expired', 'the pending approval expires');
  perform pg_temp.expect((pg_temp.item(current_setting('test.out_b')::uuid)).status = 'cancelled', 'the queued reply is cancelled');
  perform pg_temp.expect((pg_temp.reply_of(current_setting('test.out_b')::uuid)).delivery_status = 'failed' and (pg_temp.reply_of(current_setting('test.out_b')::uuid)).error_code = 'opted_out', 'its message says why');
  perform pg_temp.expect(pg_temp.state_of('update public.whatsapp_opt_outs set method = ''backfill''') = '42501', 'an opt-out cannot be edited');
  perform pg_temp.expect(pg_temp.state_of('delete from public.whatsapp_opt_outs') = '42501', 'an opt-out cannot be removed');
end $$;
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-4', '50670000002', 'Una pregunta normal después') = 'accepted', 'B writes again');
do $$
declare c uuid := pg_temp.conv(1, '50670000002'); t2 uuid := pg_temp.conv(2, '50670000002'); r uuid; n int;
begin
  -- the last message is no keyword: only the stored opt-out refuses
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000001');
  perform pg_temp.expect(pg_temp.state_of(format('select public.request_customer_reply_approval(%L, %L, ''Hola'')', c, pg_temp.last_in(c))) = '23514', 'no reply can be proposed after an opt-out');
  reset role;
  perform pg_temp.expect(pg_temp.state_of(format('insert into public.approval_requests (tenant_id, kind, conversation_id, draft) values (''70000000-0000-4000-8000-0000000000b1'', ''customer_reply'', %L, ''{}'')', c)) = '23514', 'no path creates an approval');
  perform pg_temp.expect(pg_temp.state_of(format('update public.approval_requests set status = ''pending'', decided_at = null where id = %L', current_setting('test.req_b'))) = '23514', 'an expired approval cannot come back');
  perform pg_temp.expect(pg_temp.state_of(format('insert into public.outbox_messages (tenant_id, integration_account_id, conversation_id, payload, idempotency_key, authorization_id) select tenant_id, integration_account_id, id, ''{"to":"50670000002"}'', ''directo'', gen_random_uuid() from public.conversations where id = %L', c)) = '23514', 'no path queues');
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000002');
  perform pg_temp.expect(public.whatsapp_reply_blocked(c), 'drafting is blocked after an opt-out');
  reset role;
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000004');
  perform pg_temp.expect(not public.whatsapp_reply_blocked(t2), 'the other company may still draft');
  perform pg_temp.expect(pg_temp.state_of(format('select public.whatsapp_reply_blocked(%L)', c)) = '42501', 'another company learns nothing');
  reset role;
  -- the other company is not affected
  r := pg_temp.ask(t2, 'Respuesta de la otra empresa', '70000000-0000-4000-8000-000000000004');
  perform pg_temp.expect(pg_temp.decide(r, '70000000-0000-4000-8000-000000000004') = 'approved_queued_not_sent', 'T2 can still answer the same number');
  perform set_config('test.req_t2', r::text, false);
  -- isolation of what each company can read
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000004');
  select count(*) into n from public.whatsapp_opt_outs;
  perform pg_temp.expect(n = 0, 'T2 must not see the opt-outs of T1');
  select count(*) into n from public.outbox_messages where tenant_id = '70000000-0000-4000-8000-0000000000b1';
  perform pg_temp.expect(n = 0, 'T2 must not see the queue of T1');
  reset role;
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000002');
  select count(*) into n from public.whatsapp_opt_outs;
  perform pg_temp.expect(n = 1, 'a member sees the opt-outs of the own company');
  perform pg_temp.expect(pg_temp.state_of('delete from public.whatsapp_opt_outs') = '42501', 'a member cannot lift one');
  reset role;
end $$;

-- anonymizing the contact does not lift its opt-out
do $$
declare c uuid := pg_temp.conv(1, '50670000002');
begin
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000001');
  perform public.erase_contact((select contact_id from public.conversations where id = c));
  reset role;
end $$;
select pg_temp.expect(pg_temp.inbound(1, 'wa-b-5', '50670000002', 'Hola otra vez') = 'accepted', 'the erased number writes again');
do $$
declare c uuid := pg_temp.conv(1, '50670000002'); contact uuid;
begin
  select ci.contact_id into contact from public.contact_identities ci where ci.tenant_id = '70000000-0000-4000-8000-0000000000b1' and ci.value_normalized = '50670000002';
  perform pg_temp.expect(private.whatsapp_opted_out('70000000-0000-4000-8000-0000000000b1', contact), 'the opt-out survives erasure and a new contact record');
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000001');
  perform pg_temp.expect(public.whatsapp_reply_blocked(c), 'and drafting stays blocked in the thread, which ingestion keeps on the anonymized contact');
  reset role;
end $$;

-- ---------------------------------------------------------------- outbox: one claim, limited retries, idempotent results
select pg_temp.claim();  -- takes what earlier blocks left (A of T1 and the reply of T2)
do $$
declare a uuid; t uuid;
begin
  select id into a from public.outbox_messages where approval_request_id = current_setting('test.req_a')::uuid;
  perform pg_temp.expect((pg_temp.item(a)).status = 'sending' and (pg_temp.item(a)).attempts = 1, 'claimed once');
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'a claimed item is not handed out twice');
  t := pg_temp.token(a);
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''retry'', null, ''rate_limited'')', a, gen_random_uuid())) = '23514', 'a wrong claim token');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''retry'', null, ''Mensaje libre del proveedor'')', a, t)) = '22023', 'only codes are stored');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''accepted'')', a, t)) = '22023', 'an acceptance needs the provider id');
  perform pg_temp.expect(pg_temp.done(a, t, 'retry', null, 'rate_limited') ->> 'status' = 'pending', 'scheduled again');
  perform pg_temp.expect(pg_temp.done(a, t, 'retry', null, 'rate_limited') ->> 'duplicate' = 'true', 'the same report twice changes nothing');
  perform pg_temp.expect((pg_temp.item(a)).next_attempt_at > now() and jsonb_array_length(pg_temp.claim()) = 0, 'not before its time');
  for i in 2..5 loop
    update public.outbox_messages set next_attempt_at = now() where id = a;
    perform pg_temp.claim();
    perform pg_temp.expect((pg_temp.item(a)).attempts = i, 'attempt ' || i);
    perform pg_temp.done(a, pg_temp.token(a), 'retry', null, 'rate_limited');
  end loop;
  perform pg_temp.expect((pg_temp.item(a)).status = 'failed' and (pg_temp.item(a)).error = 'attempts_exhausted' and (pg_temp.item(a)).attempts = 5, 'five attempts and no more');
  update public.outbox_messages set next_attempt_at = now() where id = a;
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'a failed item is never claimed');
  perform pg_temp.expect((pg_temp.reply_of(a)).delivery_status = 'failed', 'the message says it failed');
end $$;

-- accepted, then delivery notifications that only move forward
select pg_temp.expect(pg_temp.inbound(1, 'wa-c-1', '50670000003', 'Precio') = 'accepted', 'inbound C');
select set_config('test.out_c', pg_temp.queued('50670000003', 'Respuesta C')::text, false);
select pg_temp.claim();
do $$
declare c uuid := current_setting('test.out_c')::uuid; t uuid := pg_temp.token(current_setting('test.out_c')::uuid);
begin
  perform pg_temp.expect(pg_temp.done(c, t, 'accepted', 'wamid.C1') ->> 'status' = 'sent', 'accepted');
  perform pg_temp.expect(pg_temp.done(c, t, 'accepted', 'wamid.C1') ->> 'duplicate' = 'true', 'accepted twice');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''accepted'', ''wamid.OTRO'')', c, t)) = '23514', 'another provider id for the same claim');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''rejected'', null, ''invalid_recipient'')', c, t)) = '23514', 'an accepted item cannot be rejected later');
  perform pg_temp.expect(pg_temp.delivery('clave-desconocida', 'wamid.C1', 'delivered') = 'rejected', 'unknown inbound key');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t2', 'wamid.C1', 'delivered') = 'unknown', 'another company cannot move it');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t1', 'wamid.C1', 'delivered') = 'applied', 'delivered');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t1', 'wamid.C1', 'delivered') = 'ignored', 'delivered twice');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t1', 'wamid.C1', 'sent') = 'ignored', 'never backwards');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t1', 'wamid.C1', 'read') = 'applied', 'read');
  perform pg_temp.expect(pg_temp.delivery('wa-key-t1', 'wamid.C1', 'failed') = 'ignored', 'a read message did not fail');
  perform pg_temp.expect((pg_temp.reply_of(c)).delivery_status = 'read' and (pg_temp.reply_of(c)).provider_message_id = 'wamid.C1', 'the message carries the state');
end $$;

-- an unknown result is never retried; an expired lease is unknown; a late acceptance is kept
select pg_temp.expect(pg_temp.inbound(1, 'wa-d-1', '50670000004', 'Consulta D') = 'accepted', 'inbound D');
select pg_temp.expect(pg_temp.inbound(1, 'wa-e-1', '50670000005', 'Consulta E') = 'accepted', 'inbound E');
select set_config('test.out_d', pg_temp.queued('50670000004', 'Respuesta D')::text, false);
select set_config('test.out_e', pg_temp.queued('50670000005', 'Respuesta E')::text, false);
select pg_temp.claim();
do $$
declare d uuid := current_setting('test.out_d')::uuid; e uuid := current_setting('test.out_e')::uuid; t uuid;
begin
  perform pg_temp.done(d, pg_temp.token(d), 'unknown', null, 'connection_lost');
  perform pg_temp.expect((pg_temp.item(d)).status = 'failed' and (pg_temp.item(d)).error = 'outcome_unknown', 'unknown is closed for review');
  t := pg_temp.token(e);
  update public.outbox_messages set lease_expires_at = now() - interval '1 second' where id = e;
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'an expired lease is not sent again');
  perform pg_temp.expect((pg_temp.item(e)).status = 'failed' and (pg_temp.item(e)).error = 'outcome_unknown', 'it is closed as unknown');
  perform pg_temp.expect(pg_temp.done(e, t, 'accepted', 'wamid.E1') ->> 'status' = 'sent', 'a late acceptance is the truth');
  perform pg_temp.expect((pg_temp.reply_of(e)).delivery_status = 'sent' and (pg_temp.reply_of(e)).error_code is null, 'the message is corrected');
end $$;
do $$
declare c uuid := pg_temp.conv(1, '50670000004');
begin
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.ask(%L, %L)', c, 'Respuesta duplicada')) = '23505', 'an unknown outcome cannot be proposed again');
end $$;

-- a confirmed rejection may be proposed again, but it creates a new approval and a new outbox idempotency key
select pg_temp.expect(pg_temp.inbound(1, 'wa-i-1', '50670000009', 'Consulta I') = 'accepted', 'inbound I');
select set_config('test.out_i', pg_temp.queued('50670000009', 'Respuesta I')::text, false);
select pg_temp.claim();
do $$
declare
  old_out uuid := current_setting('test.out_i')::uuid;
  old_request uuid;
  new_request uuid;
  new_out uuid;
  c uuid := pg_temp.conv(1, '50670000009');
  n int;
begin
  perform pg_temp.done(old_out, pg_temp.token(old_out), 'rejected', null, 'provider_rejected');
  old_request := (pg_temp.item(old_out)).approval_request_id;
  new_request := pg_temp.ask(c, 'Respuesta I corregida');
  perform pg_temp.expect(new_request <> old_request, 'retry must create a new human approval');
  perform pg_temp.expect(pg_temp.decide(new_request) = 'approved_queued_not_sent', 'the corrected response needs a fresh approval');
  select id into new_out from public.outbox_messages where approval_request_id = new_request;
  select count(*) into n from public.outbox_messages where conversation_id = c and approval_request_id in (old_request, new_request);
  perform pg_temp.expect(n = 2 and old_out <> new_out, 'the retry has a distinct outbox row');
  perform pg_temp.expect((select idempotency_key from public.outbox_messages where id = old_out) <> (select idempotency_key from public.outbox_messages where id = new_out), 'the retry has a distinct idempotency key');
end $$;

-- the claim checks again: window, account, state, and an opt-out that arrived while a reply was on its way
select pg_temp.expect(pg_temp.inbound(1, 'wa-f-1', '50670000006', 'Consulta F') = 'accepted', 'inbound F');
select pg_temp.expect(pg_temp.inbound(1, 'wa-g-1', '50670000007', 'Consulta G') = 'accepted', 'inbound G');
select pg_temp.expect(pg_temp.inbound(1, 'wa-h-1', '50670000008', 'Consulta H') = 'accepted', 'inbound H');
select set_config('test.out_f', pg_temp.queued('50670000006', 'Respuesta F')::text, false);
select set_config('test.out_g', pg_temp.queued('50670000007', 'Respuesta G')::text, false);
select set_config('test.out_h', pg_temp.queued('50670000008', 'Respuesta H')::text, false);
update public.conversations set window_expires_at = now() - interval '1 minute' where id = pg_temp.conv(1, '50670000006');
update public.conversations set status = 'handed_off' where id = pg_temp.conv(1, '50670000007');
select pg_temp.claim();
select pg_temp.expect((pg_temp.item(current_setting('test.out_f')::uuid)).error = 'window_expired', 'an expired window cancels');
select pg_temp.expect((pg_temp.item(current_setting('test.out_g')::uuid)).error = 'conversation_unavailable', 'a handed-off conversation cancels');
select pg_temp.expect((pg_temp.item(current_setting('test.out_h')::uuid)).status = 'sending', 'H is on its way');
select pg_temp.expect(pg_temp.inbound(1, 'wa-h-2', '50670000008', 'stop') = 'accepted', 'H asks to stop while it is being sent');
do $$
declare h uuid := current_setting('test.out_h')::uuid;
begin
  perform pg_temp.expect((pg_temp.item(h)).status = 'sending', 'what is on its way is left to report');
  perform pg_temp.done(h, pg_temp.token(h), 'retry', null, 'rate_limited');
  update public.outbox_messages set next_attempt_at = now() where id = h;
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'no retry after an opt-out');
  perform pg_temp.expect((pg_temp.item(h)).status = 'cancelled' and (pg_temp.item(h)).error = 'opted_out', 'cancelled by the opt-out');
end $$;

-- ---------------------------------------------------------------- a new proposal only after a confirmed non-send, always with a new human approval
create function pg_temp.refusal(p_conv uuid)
returns text language plpgsql as $$
begin
  perform pg_temp.ask(p_conv, 'Respuesta nueva');
  return 'aceptada';
exception when others then
  return sqlstate || ' ' || sqlerrm;
end $$;
-- queues the first reply of a new customer and returns its outbox id, already claimed
create function pg_temp.claimed_for(p_number text)
returns uuid language plpgsql as $$
declare o uuid;
begin
  perform pg_temp.inbound(1, 'wa-' || p_number, p_number, 'Consulta');
  o := pg_temp.queued(p_number, 'Respuesta nueva');
  perform pg_temp.claim();
  return o;
end $$;
create function pg_temp.listed(p_conv uuid, p_request uuid)
returns jsonb language plpgsql as $$
declare r jsonb; m uuid;
begin
  select id into m from public.messages where approval_request_id = p_request and direction = 'out';
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000002');
  select item into r from jsonb_array_elements(public.list_messages(p_conv)) item where item ->> 'id' = m::text;
  reset role;
  return r;
end $$;

-- inside one transaction now() is a single instant: the earlier proposals of a conversation are aged so that their order is the real one
create function pg_temp.age(p_conv uuid)
returns void language sql as $$ update public.approval_requests set created_at = created_at - interval '1 minute' where conversation_id = p_conv $$;

-- the provider's own rejection code is a confirmed non-send, and is read as one
do $$
declare o uuid := pg_temp.claimed_for('50670000010'); c uuid := pg_temp.conv(1, '50670000010'); req uuid; seen jsonb; again uuid;
begin
  perform pg_temp.done(o, pg_temp.token(o), 'rejected', null, 'invalid_recipient');
  req := (pg_temp.item(o)).approval_request_id;
  seen := pg_temp.listed(c, req);
  perform pg_temp.expect(seen ->> 'errorCode' = 'provider_rejected' and (seen ->> 'customerReply')::boolean, 'a confirmed rejection is listed with the one code that says so, got ' || coalesce(seen ->> 'errorCode', 'null'));
  perform pg_temp.expect((pg_temp.item(o)).error = 'provider_rejected', 'the queue says the same');
  perform pg_temp.expect(exists (select 1 from public.action_log where approval_request_id = req and action_kind = 'outbox.rejected' and reason = 'invalid_recipient'), 'the provider code is kept in the action log');
  perform pg_temp.expect(pg_temp.done(o, (pg_temp.item(o)).claim_token, 'rejected', null, 'invalid_recipient') ->> 'duplicate' = 'true', 'the same rejection twice');
  -- nothing goes out by itself, a new proposal is only pending, asking twice keeps one, and only an administrator approves it
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'nothing is queued by the rejection itself');
  again := pg_temp.ask(c, 'Respuesta corregida');
  perform pg_temp.expect(again <> req and (select status from public.approval_requests where id = again) = 'pending', 'a new pending approval');
  perform pg_temp.expect(pg_temp.ask(c, 'Respuesta corregida otra vez') = again, 'asking again keeps the same pending approval');
  perform pg_temp.expect(jsonb_array_length(pg_temp.claim()) = 0, 'a pending proposal sends nothing');
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000002');
  perform pg_temp.expect(pg_temp.state_of(format('select public.decide_customer_reply_approval(%L, true)', again)) = '42501', 'the writer cannot approve the retry');
  reset role;
end $$;

-- only approvals of WhatsApp replies are marked as such
do $$
declare c uuid; req uuid; seen jsonb;
begin
  perform pg_temp.inbound(1, 'wa-50670000016', '50670000016', 'Consulta');
  c := pg_temp.conv(1, '50670000016');
  insert into public.approval_requests (tenant_id, kind, conversation_id, draft) values ('70000000-0000-4000-8000-0000000000b1', 'meeting_request', c, '{}') returning id into req;
  insert into public.messages (tenant_id, conversation_id, direction, sender_kind, content_type, body, delivery_status, error_code, approval_request_id)
  values ('70000000-0000-4000-8000-0000000000b1', c, 'out', 'nex', 'text', 'Reunion propuesta', 'queued', 'otro', req);
  seen := pg_temp.listed(c, req);
  perform pg_temp.expect(not (seen ->> 'customerReply')::boolean and seen ->> 'errorCode' is null, 'a meeting message is not a customer reply');
end $$;

-- attempts used up are a confirmed non-send
do $$
declare o uuid := pg_temp.claimed_for('50670000011'); c uuid := pg_temp.conv(1, '50670000011');
begin
  for i in 1..5 loop
    if i > 1 then update public.outbox_messages set next_attempt_at = now() where id = o; perform pg_temp.claim(); end if;
    perform pg_temp.done(o, pg_temp.token(o), 'retry', null, 'rate_limited');
    if i < 5 then perform pg_temp.expect(pg_temp.refusal(c) like '23505%', 'no new proposal while attempts remain'); end if;
  end loop;
  perform pg_temp.expect(pg_temp.refusal(c) = 'aceptada', 'a new proposal after the last confirmed failure');
end $$;

-- sending, a lease that ran out, accepted, and accepted then reported as failed: none can be proposed again
do $$
declare o uuid := pg_temp.claimed_for('50670000012'); c uuid := pg_temp.conv(1, '50670000012'); t uuid := pg_temp.token(o);
begin
  perform pg_temp.expect(pg_temp.refusal(c) like '23505%', 'not while it is being sent');
  update public.outbox_messages set lease_expires_at = now() - interval '1 second' where id = o;
  perform pg_temp.claim();
  perform pg_temp.expect(pg_temp.refusal(c) like '23505%', 'not after a lease ran out');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''rejected'', null, ''invalid_recipient'')', o, t)) = '23514', 'a late rejection cannot reopen an unknown result');
  perform pg_temp.expect(pg_temp.state_of(format('select pg_temp.done(%L, %L, ''retry'', null, ''rate_limited'')', o, t)) = '23514', 'nor a late retry');
  perform pg_temp.done(o, t, 'accepted', 'wamid.K1');
  perform pg_temp.expect(pg_temp.refusal(c) like '23505%', 'not once accepted');
  perform pg_temp.delivery('wa-key-t1', 'wamid.K1', 'failed');
  perform pg_temp.expect(pg_temp.refusal(c) like '23505%', 'not after a delivery failure of an accepted message');
end $$;

-- a cancellation before sending can be proposed again once its cause is gone
do $$
declare o uuid; c uuid;
begin
  perform pg_temp.inbound(1, 'wa-50670000013', '50670000013', 'Consulta');
  c := pg_temp.conv(1, '50670000013');
  o := pg_temp.queued('50670000013', 'Respuesta nueva');
  update public.conversations set status = 'handed_off' where id = c;
  perform pg_temp.claim();
  update public.conversations set status = 'open' where id = c;
  perform pg_temp.expect(pg_temp.refusal(c) = 'aceptada', 'a new proposal after a cancellation before sending');
end $$;

-- proposals that expired without being queued do not use up the retries
do $$
declare c uuid; r uuid; o uuid;
begin
  perform pg_temp.inbound(1, 'wa-50670000014', '50670000014', 'Consulta');
  c := pg_temp.conv(1, '50670000014');
  for i in 1..5 loop
    r := pg_temp.ask(c, 'Respuesta nueva');
    update public.approval_requests set status = 'expired', decided_at = now() where id = r;
    perform pg_temp.age(c);
  end loop;
  o := pg_temp.queued('50670000014', 'Respuesta nueva');
  perform pg_temp.claim();
  perform pg_temp.done(o, pg_temp.token(o), 'rejected', null, 'provider_rejected');
  perform pg_temp.expect(pg_temp.refusal(c) = 'aceptada', 'a first confirmed failure can be retried, however many proposals expired: ' || pg_temp.refusal(c));
end $$;

-- at most four queued replies to one message, and an expired proposal does not open a way around it
do $$
declare c uuid; r uuid; o uuid;
begin
  perform pg_temp.inbound(1, 'wa-50670000015', '50670000015', 'Consulta');
  c := pg_temp.conv(1, '50670000015');
  for i in 1..4 loop
    o := pg_temp.queued('50670000015', 'Respuesta nueva');
    perform pg_temp.claim();
    perform pg_temp.done(o, pg_temp.token(o), 'rejected', null, 'provider_rejected');
    perform pg_temp.age(c);
  end loop;
  perform pg_temp.expect(pg_temp.refusal(c) = '23514 reply_retry_limit', 'a fifth queued reply is refused: ' || pg_temp.refusal(c));
  -- even if the newest proposal is an expired one
  insert into public.approval_requests (tenant_id, kind, conversation_id, draft, status, decided_at, created_at)
  values ('70000000-0000-4000-8000-0000000000b1', 'customer_reply', c, jsonb_build_object('expectedInboundMessageId', pg_temp.last_in(c)), 'expired', now(), now() + interval '1 minute');
  perform pg_temp.expect(pg_temp.refusal(c) = '23514 reply_retry_limit', 'the limit holds after an expiry: ' || pg_temp.refusal(c));
  perform pg_temp.expect((select count(*) from public.outbox_messages where conversation_id = c) = 4, 'four queue items and no more');
  perform pg_temp.expect(pg_temp.inbound(1, 'wa-50670000015-b', '50670000015', 'Sigo esperando') = 'accepted', 'a new customer message');
  perform pg_temp.expect(pg_temp.refusal(c) = 'aceptada', 'starts its own count');
end $$;

-- ---------------------------------------------------------------- what the logs keep
do $$
declare t1 uuid := '70000000-0000-4000-8000-0000000000b1'; kept text; claims text;
begin
  select coalesce(string_agg(changed::text, ' '), '') into kept from public.audit_log where tenant_id = t1 and table_name in ('outbox_messages', 'approval_requests', 'whatsapp_opt_outs');
  perform pg_temp.expect(length(kept) > 0, 'the changes are audited');
  perform pg_temp.expect(kept !~ 'TEXTO-RESPUESTA-SECRETO|TEXTO-CLIENTE-SECRETO|Respuesta [A-H]|5067000000', 'the audit must hold no text and no number');
  select coalesce(string_agg(claim_token::text, '|'), 'ninguno') into claims from public.outbox_messages where claim_token is not null;
  perform pg_temp.expect(kept !~ claims, 'the audit must hold no claim token');
  select coalesce(string_agg(summary || ' ' || coalesce(reason, ''), ' '), '') into kept from public.action_log where tenant_id = t1 and action_kind ~ '^(outbox|consent)\.';
  perform pg_temp.expect(length(kept) > 0, 'the actions are logged');
  perform pg_temp.expect(kept !~ 'TEXTO-|Respuesta [A-H]|5067000000|BAJA', 'the action log must hold no text and no number');
  select coalesce(string_agg(evidence::text, ' '), '') into kept from public.consent_records where tenant_id = t1;
  perform pg_temp.expect(kept !~ 'BAJA|stop|5067000000', 'the consent evidence must hold no text and no number');
end $$;

-- deleting the company still removes everything, opt-outs included
do $$
declare t1 uuid := '70000000-0000-4000-8000-0000000000b1';
begin
  perform pg_temp.as_user('70000000-0000-4000-8000-000000000001');
  perform public.delete_company(t1, 'WhatsApp Uno');
  reset role;
  perform pg_temp.expect(not exists (select 1 from public.whatsapp_opt_outs where tenant_id = t1), 'opt-outs removed with the company');
end $$;

select 'whatsapp_replies: OK';
