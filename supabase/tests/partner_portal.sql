-- Secure partner portal: verified partner lookup, PII-minimal snapshot, atomic referral signup,
-- self-referral rejection, and isolation from an unrelated user. All fixtures are rolled back.
-- Run after the migrations with: psql -v ON_ERROR_STOP=1 -f supabase/tests/partner_portal.sql

begin;

create function pg_temp.as_user(uid uuid)
returns void language plpgsql as $$
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid, 'role', 'authenticated')::text, true);
end $$;

create function pg_temp.expect(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
end $$;

grant execute on function pg_temp.as_user(uuid), pg_temp.expect(boolean, text) to authenticated, service_role;

insert into auth.users (id, email, email_confirmed_at) values
  ('96000000-0000-4000-8000-000000000001', 'portal-partner@example.test', now()),
  ('96000000-0000-4000-8000-000000000002', 'portal-customer@example.test', now()),
  ('96000000-0000-4000-8000-000000000003', 'portal-outsider@example.test', now());

insert into public.tenants (id, name)
values ('96000000-0000-4000-8000-0000000000b1', 'Partner Portal Test');

insert into public.memberships (user_id, tenant_id, role)
values ('96000000-0000-4000-8000-000000000001', '96000000-0000-4000-8000-0000000000b1', 'owner');

insert into public.partner_program_states (tenant_id, state, revision, created_by, updated_by)
values (
  '96000000-0000-4000-8000-0000000000b1',
  jsonb_build_object(
    'sequence', 1,
    'programs', jsonb_build_array(jsonb_build_object(
      'tenantId', '96000000-0000-4000-8000-0000000000b1',
      'tierThresholds', jsonb_build_array(10, 21, 35, 75, 150)
    )),
    'partners', jsonb_build_array(jsonb_build_object(
      'id', 'pt_test_9601',
      'tenantId', '96000000-0000-4000-8000-0000000000b1',
      'name', 'Portal Test Partner',
      'email', 'portal-partner@example.test',
      'category', 'referral',
      'status', 'active',
      'tierId', 'registered',
      'code', 'KYN-TST1',
      'link', 'https://kynova.test/r/KYN-TST1'
    )),
    'clicks', '[]'::jsonb,
    'clients', '[]'::jsonb,
    'commissions', '[]'::jsonb,
    'adjustments', '[]'::jsonb,
    'payouts', '[]'::jsonb,
    'audit', '[]'::jsonb
  ),
  1,
  '96000000-0000-4000-8000-000000000001',
  '96000000-0000-4000-8000-000000000001'
);

do $$
declare
  v jsonb;
begin
  perform pg_temp.as_user('96000000-0000-4000-8000-000000000001');
  v := public.partner_portal_snapshot();
  perform pg_temp.expect(v#>>'{partner,code}' = 'KYN-TST1', 'verified partner can read its own portal');
  perform pg_temp.expect(v#>>'{metrics,signups}' = '0', 'new partner starts with an empty funnel');
  perform pg_temp.expect(v::text not like '%@example.test%', 'portal snapshot omits partner PII');
  reset role;

  perform pg_temp.as_user('96000000-0000-4000-8000-000000000002');
  v := public.create_company_from_partner_referral('Portal Referred Test Co', 'KYN-TST1');
  perform pg_temp.expect(v->>'referralAttributed' = 'true' and v->>'tenantId' is not null,
    'verified customer signup is atomically attributed');
  reset role;

  perform pg_temp.as_user('96000000-0000-4000-8000-000000000001');
  v := public.partner_portal_snapshot();
  perform pg_temp.expect(v#>>'{metrics,signups}' = '1', 'portal reflects the referred signup');
  perform pg_temp.expect(exists (
    select 1 from jsonb_array_elements(v->'clients') client
    where client->>'status' = 'signedUp'
  ), 'referred customer appears with signup status');
  perform pg_temp.expect(v::text not like '%portal-customer@example.test%',
    'portal does not expose the referred customer email');
  reset role;

  perform pg_temp.as_user('96000000-0000-4000-8000-000000000001');
  v := public.create_company_from_partner_referral('Portal Self Referral Test Co', 'KYN-TST1');
  perform pg_temp.expect(v->>'referralAttributed' = 'true', 'self-referral is recorded for review');
  reset role;
  perform pg_temp.as_user('96000000-0000-4000-8000-000000000001');
  v := public.partner_portal_snapshot();
  perform pg_temp.expect(exists (
    select 1 from jsonb_array_elements(v->'clients') client
    where client->>'status' = 'rejected'
  ), 'self-referral is marked rejected');
  reset role;

  perform pg_temp.as_user('96000000-0000-4000-8000-000000000003');
  perform pg_temp.expect(public.partner_portal_snapshot() is null,
    'an unrelated verified user receives no partner portal');
  reset role;
end $$;

select 'partner_portal: all checks passed' as result;
rollback;
