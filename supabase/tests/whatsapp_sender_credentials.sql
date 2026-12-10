-- WhatsApp sender credentials: no direct table access, server-only RPCs, owner checks, tenant binding and ciphertext wipe.
-- Run after 00_bootstrap.sql and every migration. Fictitious ciphertext only; no provider is contacted.
-- Keep role changes local to one transaction and leave no fixtures behind for later CI suites.
begin;

create function pg_temp.expect(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
end $$;
create function pg_temp.state_of(stmt text)
returns text language plpgsql as $$
begin
  execute stmt;
  return '00000';
exception when others then
  return sqlstate;
end $$;
grant execute on function pg_temp.expect(boolean, text), pg_temp.state_of(text) to authenticated, service_role;

insert into auth.users (id, email) values
  ('81000000-0000-4000-8000-000000000001', 'wa-credential-owner@example.test'),
  ('81000000-0000-4000-8000-000000000002', 'wa-credential-member@example.test'),
  ('81000000-0000-4000-8000-000000000003', 'wa-credential-other@example.test');
insert into public.tenants (id, name, status) values
  ('81000000-0000-4000-8000-0000000000b1', 'WhatsApp Credential One', 'active'),
  ('81000000-0000-4000-8000-0000000000b2', 'WhatsApp Credential Two', 'active');
insert into public.memberships (user_id, tenant_id, role) values
  ('81000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-0000000000b1', 'owner'),
  ('81000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-0000000000b1', 'member'),
  ('81000000-0000-4000-8000-000000000003', '81000000-0000-4000-8000-0000000000b2', 'owner');
insert into public.integration_accounts (id, tenant_id, category, provider, display_name, status, external_account_id) values
  ('81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-0000000000b1', 'conversation', 'whatsapp', 'WA Credential One', 'active', '123456789012345'),
  ('81000000-0000-4000-8000-0000000000c2', '81000000-0000-4000-8000-0000000000b2', 'conversation', 'whatsapp', 'WA Credential Two', 'active', '123456789012346');

-- Plain roles cannot access credentials or call server RPCs.
set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-4000-8000-000000000001', true);
select pg_temp.expect(pg_temp.state_of('select * from public.whatsapp_sender_credentials') = '42501', 'no direct credential table access');
select pg_temp.expect(pg_temp.state_of($q$select public.get_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1')$q$) = '42501', 'authenticated cannot call the secret lookup');
select pg_temp.expect(pg_temp.state_of($q$select public.verify_whatsapp_webhook_token(repeat('a', 64), repeat('b', 64))$q$) = '42501', 'authenticated cannot probe webhook credentials');
reset role;

-- A service-role call still cannot save for an ordinary member or cross-account phone number.
set local role service_role;
select pg_temp.expect(pg_temp.state_of($q$select public.save_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-000000000002', '123456789012345', 'v99.0', 'v1.a.b')$q$) = '42501', 'member cannot manage a sender credential');
select pg_temp.expect(pg_temp.state_of($q$select public.save_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-000000000001', '123456789012346', 'v99.0', 'v1.a.b')$q$) = '23514', 'credential must match the connected phone id');
select pg_temp.expect(public.save_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-000000000001', '123456789012345', 'v99.0', 'v1.fakeiv.fakeciphertext'), 'owner can save the verified encrypted credential');
select pg_temp.expect(public.get_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1') ->> 'credentialCt' = 'v1.fakeiv.fakeciphertext', 'server can load ciphertext for the matching company');
select pg_temp.expect(public.get_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b2', '81000000-0000-4000-8000-0000000000c1') is null, 'another company cannot load it');
select pg_temp.expect(pg_temp.state_of($q$select public.revoke_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-000000000002')$q$) = '42501', 'member cannot revoke');
select pg_temp.expect(public.revoke_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1', '81000000-0000-4000-8000-000000000001'), 'owner can revoke');
select pg_temp.expect(public.get_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c1') is null, 'revocation wipes the sender credential');
select pg_temp.expect(pg_temp.state_of($q$select public.provision_whatsapp_sender_account('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-000000000002', '81000000-0000-4000-8000-0000000000c3', 'WA member', '123456789012347', 'v99.0', 'v1.fakeiv.fakeciphertext', repeat('a', 64), repeat('b', 64))$q$) = '42501', 'a member cannot provision a WhatsApp number');
select pg_temp.expect(public.provision_whatsapp_sender_account('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-000000000001', '81000000-0000-4000-8000-0000000000c3', 'WA Provisioned', '123456789012347', 'v99.0', 'v1.fakeiv.fakeciphertext', repeat('a', 64), repeat('b', 64)) = '81000000-0000-4000-8000-0000000000c3', 'owner atomically provisions an account and encrypted credential');
select pg_temp.expect(public.verify_whatsapp_webhook_token(repeat('a', 64), repeat('b', 64)), 'verification matches this company key and token hashes');
select pg_temp.expect(not public.verify_whatsapp_webhook_token(repeat('c', 64), repeat('b', 64)), 'verification refuses a wrong inbound key');
select pg_temp.expect(public.get_whatsapp_sender_credential('81000000-0000-4000-8000-0000000000b1', '81000000-0000-4000-8000-0000000000c3') ->> 'credentialCt' = 'v1.fakeiv.fakeciphertext', 'provisioning stores ciphertext only');
reset role;

select 'whatsapp_sender_credentials: OK';
rollback;
