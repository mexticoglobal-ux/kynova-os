-- Partner self-application: authenticated identity, PII isolation, manual review and no auto-activation.
-- Run after the migrations. Fake users/tenants are rolled back at the end.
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
  ('97000000-0000-4000-8000-000000000001', 'partner-admin-a@example.test', now()),
  ('97000000-0000-4000-8000-000000000002', 'verified-applicant@example.test', now()),
  ('97000000-0000-4000-8000-000000000003', 'partner-admin-b@example.test', now()),
  ('97000000-0000-4000-8000-000000000004', 'unconfirmed-applicant@example.test', null),
  ('97000000-0000-4000-8000-000000000005', 'read-only-member@example.test', now());

insert into public.tenants (id, name) values
  ('97000000-0000-4000-8000-0000000000a1', 'Partner Application Tenant A'),
  ('97000000-0000-4000-8000-0000000000b1', 'Partner Application Tenant B');

insert into public.memberships (user_id, tenant_id, role) values
  ('97000000-0000-4000-8000-000000000001', '97000000-0000-4000-8000-0000000000a1', 'owner'),
  ('97000000-0000-4000-8000-000000000003', '97000000-0000-4000-8000-0000000000b1', 'owner'),
  ('97000000-0000-4000-8000-000000000005', '97000000-0000-4000-8000-0000000000a1', 'viewer');

insert into public.partner_program_states (tenant_id, state, revision, created_by, updated_by)
select t.id,
  jsonb_build_object(
    'sequence', 0,
    'programs', jsonb_build_array(jsonb_build_object(
      'tenantId', t.id::text,
      'tierThresholds', jsonb_build_array(10, 21, 35, 75, 150)
    )),
    'partners', '[]'::jsonb,
    'clicks', '[]'::jsonb,
    'clients', '[]'::jsonb,
    'commissions', '[]'::jsonb,
    'adjustments', '[]'::jsonb,
    'payouts', '[]'::jsonb,
    'audit', '[]'::jsonb
  ), 1, m.user_id, m.user_id
from public.tenants t
join public.memberships m on m.tenant_id = t.id and m.role = 'owner'
where t.id in ('97000000-0000-4000-8000-0000000000a1', '97000000-0000-4000-8000-0000000000b1');

select pg_temp.expect(
  not has_table_privilege('authenticated', 'public.partner_applications', 'select'),
  'authenticated users cannot read application PII directly'
);

do $$
declare
  v jsonb;
  v_failed boolean;
begin
  perform pg_temp.as_user('97000000-0000-4000-8000-000000000004');
  v_failed := false;
  begin
    perform public.submit_partner_application(
      '97000000-0000-4000-8000-0000000000a1', 'Unconfirmed Applicant', 'CR',
      '+50680000001', true, true, ''
    );
  exception when insufficient_privilege then v_failed := true;
  end;
  perform pg_temp.expect(v_failed, 'unconfirmed email cannot submit an application');
  reset role;

  perform pg_temp.as_user('97000000-0000-4000-8000-000000000002');
  v := public.partner_application_for_user('97000000-0000-4000-8000-0000000000a1');
  perform pg_temp.expect(v is null, 'applicant starts without a request');
  v := public.submit_partner_application(
    '97000000-0000-4000-8000-0000000000a1', 'Verified Applicant', 'CR',
    '+50680000002', true, true, 'Community and referrals'
  );
  perform pg_temp.expect(v->>'status' = 'pending', 'valid application begins pending');
  v := public.partner_application_for_user('97000000-0000-4000-8000-0000000000a1');
  perform pg_temp.expect(v->>'status' = 'pending', 'applicant can read only own status');
  perform pg_temp.expect(
    public.partner_application_for_user('97000000-0000-4000-8000-0000000000b1') is null,
    'applicant cannot read a request from another tenant'
  );
  -- Editing is allowed while pending, but remains a single row.
  perform public.submit_partner_application(
    '97000000-0000-4000-8000-0000000000a1', 'Verified Applicant Updated', 'CR',
    '+50680000003', true, true, 'Updated referral experience'
  );
  reset role;

  perform pg_temp.as_user('97000000-0000-4000-8000-000000000001');
  v := public.list_partner_applications('97000000-0000-4000-8000-0000000000a1');
  perform pg_temp.expect(jsonb_array_length(v) = 1, 'admin sees one request, despite repeated submission');
  perform pg_temp.expect(v#>>'{0,email}' = 'verified-applicant@example.test', 'email comes from verified Auth identity');
  perform pg_temp.expect(v#>>'{0,phone}' = '+50680000003', 'admin sees updated phone for its own program');
  v_failed := false;
  begin
    perform public.list_partner_applications('97000000-0000-4000-8000-0000000000b1');
  exception when insufficient_privilege then v_failed := true;
  end;
  perform pg_temp.expect(v_failed, 'admin cannot list another tenant application');

  reset role;
  perform pg_temp.as_user('97000000-0000-4000-8000-000000000005');
  v_failed := false;
  begin
    perform public.decide_partner_application(
      '97000000-0000-4000-8000-0000000000a1',
      (v->0->>'id')::uuid, 'accepted'
    );
  exception when insufficient_privilege then v_failed := true;
  end;
  perform pg_temp.expect(v_failed, 'read-only member cannot decide an application');
  reset role;

  perform pg_temp.as_user('97000000-0000-4000-8000-000000000001');
  v := public.list_partner_applications('97000000-0000-4000-8000-0000000000a1');
  perform public.decide_partner_application(
    '97000000-0000-4000-8000-0000000000a1', (v->0->>'id')::uuid, 'accepted'
  );
  v := public.partner_application_for_user('97000000-0000-4000-8000-0000000000a1');
  perform pg_temp.expect(v is null, 'admin cannot read applicant status as their own');
  perform pg_temp.expect(not exists (
    select 1 from jsonb_array_elements(
      (select state->'partners' from public.partner_program_states
       where tenant_id = '97000000-0000-4000-8000-0000000000a1')
    ) p(value)
  ), 'acceptance alone does not create or activate a partner profile');
  reset role;

  perform pg_temp.as_user('97000000-0000-4000-8000-000000000002');
  v := public.partner_application_for_user('97000000-0000-4000-8000-0000000000a1');
  perform pg_temp.expect(v->>'status' = 'accepted', 'applicant sees the decision');
  v_failed := false;
  begin
    perform public.submit_partner_application(
      '97000000-0000-4000-8000-0000000000a1', 'Verified Applicant', 'CR',
      '+50680000002', true, true, ''
    );
  exception when unique_violation then v_failed := true;
  end;
  perform pg_temp.expect(v_failed, 'reviewed application cannot be overwritten by the applicant');
  reset role;
end $$;

select 'partner_applications: all checks passed' as result;
rollback;
