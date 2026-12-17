-- Carry a partner link through login and atomically record the new company as a referred signup.
begin;

create or replace function public.create_company_from_partner_referral(
  p_name text,
  p_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_tenant uuid;
  v_partner_tenant uuid;
  v_match_count bigint;
  v_state jsonb;
  v_partner jsonb;
  v_partner_count bigint;
  v_revision bigint;
  v_sequence bigint;
  v_at timestamptz := now();
  v_client_id text;
  v_signals jsonb := '[]'::jsonb;
  v_client jsonb;
  v_next_state jsonb;
  v_attributed boolean := false;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  v_tenant := public.create_company(p_name);

  -- A malformed, stale, ambiguous, or suspended code never blocks account creation.
  if p_code is null or p_code !~ '^[A-Z]{2,4}-[A-Z0-9]{4}$' then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;

  select lower(btrim(u.email)) into v_email
    from auth.users u
   where u.id = v_user and u.email_confirmed_at is not null;
  if v_email is null or v_email = '' then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;

  select count(*), (array_agg(s.tenant_id))[1]
    into v_match_count, v_partner_tenant
    from public.partner_program_states s
    cross join lateral jsonb_array_elements(coalesce(s.state->'partners', '[]'::jsonb)) p(value)
   where p.value->>'code' = p_code
     and p.value->>'status' = 'active'
     and p.value->>'category' = 'referral'
     and exists (
       select 1 from jsonb_array_elements(coalesce(s.state->'programs', '[]'::jsonb)) g(value)
        where g.value->>'tenantId' = s.tenant_id::text
     );
  if v_match_count <> 1 then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;

  -- Lock the snapshot, then re-check the code so a concurrent suspension wins before attribution.
  select s.state, s.revision into v_state, v_revision
    from public.partner_program_states s
   where s.tenant_id = v_partner_tenant
   for update;
  if not found then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;

  select count(*), (array_agg(p.value))[1]
    into v_partner_count, v_partner
    from jsonb_array_elements(coalesce(v_state->'partners', '[]'::jsonb)) p(value)
   where p.value->>'tenantId' = v_partner_tenant::text
     and p.value->>'code' = p_code
     and p.value->>'status' = 'active'
     and p.value->>'category' = 'referral';
  if v_partner_count <> 1 or v_partner->>'id' is null then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(v_state->'clients', '[]'::jsonb)) c(value)
     where c.value->>'tenantId' = v_partner_tenant::text
       and c.value->>'clientRef' = v_tenant::text
  ) then
    return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', false);
  end if;

  if lower(btrim(v_partner->>'email')) = v_email then
    v_signals := jsonb_build_array('sameEmail');
  end if;
  v_sequence := coalesce((v_state->>'sequence')::bigint, 0) + 1;
  v_client_id := 'cl_' || lpad(v_sequence::text, 4, '0');
  v_client := jsonb_build_object(
    'id', v_client_id,
    'tenantId', v_partner_tenant,
    'partnerId', v_partner->>'id',
    'clientRef', v_tenant,
    'name', (select t.name from public.tenants t where t.id = v_tenant),
    'email', v_email,
    'status', case when jsonb_array_length(v_signals) > 0 then 'rejected' else 'signedUp' end,
    'signals', v_signals,
    'signedUpAt', v_at
  );

  v_next_state := jsonb_set(
    jsonb_set(
      jsonb_set(
        v_state,
        '{clients}',
        coalesce(v_state->'clients', '[]'::jsonb) || jsonb_build_array(v_client),
        true
      ),
      '{audit}',
      coalesce(v_state->'audit', '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
        'at', v_at,
        'actor', v_user,
        'tenantId', v_partner_tenant,
        'action', 'referral.signup',
        'detail', v_client_id || ' · ' || (v_partner->>'id') ||
          case when jsonb_array_length(v_signals) > 0 then ' · sameEmail' else '' end
      )),
      true
    ),
    '{sequence}', to_jsonb(v_sequence), true
  );

  if pg_column_size(v_next_state) < 1048576 then
    update public.partner_program_states
       set state = v_next_state,
           revision = v_revision + 1,
           updated_by = v_user,
           updated_at = v_at
     where tenant_id = v_partner_tenant;
    v_attributed := true;
  end if;

  return jsonb_build_object('tenantId', v_tenant, 'referralAttributed', v_attributed);
end;
$$;

revoke all on function public.create_company_from_partner_referral(text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_company_from_partner_referral(text, text)
  to authenticated;

commit;
