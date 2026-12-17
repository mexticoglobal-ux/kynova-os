-- A partner may read only a minimal view of their own referral program records.
-- The lookup is based on the currently authenticated, verified email address.
begin;

create or replace function public.partner_portal_snapshot()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_matches bigint;
  v_tenant uuid;
  v_state jsonb;
  v_partner jsonb;
  v_partner_id text;
  v_active bigint;
  v_signup_count bigint;
  v_tier text;
  v_rate integer;
  v_thresholds integer[];
  v_available numeric;
begin
  if v_user is null then
    raise exception 'unauthorized' using errcode = '28000';
  end if;

  select lower(btrim(u.email)) into v_email
    from auth.users u
   where u.id = v_user and u.email_confirmed_at is not null;
  if v_email is null or v_email = '' then
    raise exception 'verified_email_required' using errcode = '42501';
  end if;

  select count(*), (array_agg(s.tenant_id))[1], (array_agg(s.state))[1], (array_agg(p.value))[1]
    into v_matches, v_tenant, v_state, v_partner
    from public.partner_program_states s
    cross join lateral jsonb_array_elements(coalesce(s.state->'partners', '[]'::jsonb)) p(value)
   where lower(btrim(p.value->>'email')) = v_email
     and p.value->>'status' = 'active'
     and p.value->>'category' = 'referral'
     and exists (
       select 1 from jsonb_array_elements(coalesce(s.state->'programs', '[]'::jsonb)) g(value)
        where g.value->>'tenantId' = s.tenant_id::text
     );

  -- Ambiguous identities fail closed. No tenant ID or partner existence is returned to the caller.
  if v_matches <> 1 then
    return null;
  end if;
  v_partner_id := v_partner->>'id';
  if v_partner_id is null or v_partner_id = '' then return null; end if;

  select array[
    coalesce((g.value->'tierThresholds'->>0)::integer, 10),
    coalesce((g.value->'tierThresholds'->>1)::integer, 21),
    coalesce((g.value->'tierThresholds'->>2)::integer, 35),
    coalesce((g.value->'tierThresholds'->>3)::integer, 75),
    coalesce((g.value->'tierThresholds'->>4)::integer, 150)
  ] into v_thresholds
    from jsonb_array_elements(coalesce(v_state->'programs', '[]'::jsonb)) g(value)
   where g.value->>'tenantId' = v_tenant::text;
  v_thresholds := coalesce(v_thresholds, array[10,21,35,75,150]);

  select count(*) into v_active
    from jsonb_array_elements(coalesce(v_state->'clients', '[]'::jsonb)) c(value)
   where c.value->>'tenantId' = v_tenant::text
     and c.value->>'partnerId' = v_partner_id
     and c.value->>'status' = 'active';
  select count(*) into v_signup_count
    from jsonb_array_elements(coalesce(v_state->'clients', '[]'::jsonb)) c(value)
   where c.value->>'tenantId' = v_tenant::text and c.value->>'partnerId' = v_partner_id;

  if v_active > v_thresholds[5] and v_partner->>'tierId' = 'strategic' then
    v_tier := 'strategic'; v_rate := 1000;
  elsif v_active <= v_thresholds[1] then v_tier := 'registered'; v_rate := 500;
  elsif v_active <= v_thresholds[2] then v_tier := 'silver'; v_rate := 600;
  elsif v_active <= v_thresholds[3] then v_tier := 'gold'; v_rate := 700;
  elsif v_active <= v_thresholds[4] then v_tier := 'platinum'; v_rate := 800;
  else v_tier := 'diamond'; v_rate := 900;
  end if;

  select coalesce(sum((x.value->>'amountMicros')::numeric), 0)
    into v_available
    from jsonb_array_elements(coalesce(v_state->'commissions', '[]'::jsonb)) x(value)
   where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id
     and x.value->>'status' = 'approved' and x.value->>'payoutId' is null;
  v_available := v_available + coalesce((
    select sum((x.value->>'amountMicros')::numeric)
      from jsonb_array_elements(coalesce(v_state->'adjustments', '[]'::jsonb)) x(value)
     where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id
       and x.value->>'payoutId' is null
  ), 0);

  return jsonb_build_object(
    'partner', jsonb_build_object(
      'name', v_partner->>'name', 'category', v_partner->>'category',
      'status', v_partner->>'status', 'tier', v_tier, 'ratePercent', v_rate::numeric / 100,
      'code', v_partner->>'code', 'link', v_partner->>'link'
    ),
    'metrics', jsonb_build_object(
      'activePayingClients', v_active, 'signups', v_signup_count,
      'validatingMicros', coalesce((select sum((x.value->>'amountMicros')::numeric)
        from jsonb_array_elements(coalesce(v_state->'commissions', '[]'::jsonb)) x(value)
        where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id and x.value->>'status' = 'validating'), 0),
      'approvedMicros', coalesce((select sum((x.value->>'amountMicros')::numeric)
        from jsonb_array_elements(coalesce(v_state->'commissions', '[]'::jsonb)) x(value)
        where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id and x.value->>'status' = 'approved'), 0),
      'paidMicros', coalesce((select sum((x.value->>'amountMicros')::numeric)
        from jsonb_array_elements(coalesce(v_state->'commissions', '[]'::jsonb)) x(value)
        where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id and x.value->>'status' = 'paid'), 0),
      'availableMicros', v_available, 'minimumPayoutMicros', 100000000
    ),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'label', 'Cliente ' || ranked.position,
        'status', ranked.status,
        'planId', ranked.plan_id,
        'since', ranked.signed_up_at
      ) order by ranked.position)
      from (
        select row_number() over (order by c.value->>'signedUpAt', c.value->>'id') as position,
               c.value->>'status' as status, c.value->>'planId' as plan_id,
               c.value->>'signedUpAt' as signed_up_at
          from jsonb_array_elements(coalesce(v_state->'clients', '[]'::jsonb)) c(value)
         where c.value->>'tenantId' = v_tenant::text and c.value->>'partnerId' = v_partner_id
      ) ranked
    ), '[]'::jsonb),
    'commissions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'periodStart', x.value->>'periodStart',
        'amountMicros', (x.value->>'amountMicros')::numeric,
        'status', x.value->>'status', 'validUntil', x.value->>'validUntil'
      ) order by x.value->>'periodStart' desc)
      from jsonb_array_elements(coalesce(v_state->'commissions', '[]'::jsonb)) x(value)
     where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id
    ), '[]'::jsonb),
    'payouts', coalesce((
      select jsonb_agg(jsonb_build_object(
        'amountMicros', (x.value->>'amountMicros')::numeric,
        'status', x.value->>'status', 'requestedAt', x.value->>'requestedAt',
        'paidAt', x.value->>'paidAt'
      ) order by x.value->>'requestedAt' desc)
      from jsonb_array_elements(coalesce(v_state->'payouts', '[]'::jsonb)) x(value)
     where x.value->>'tenantId' = v_tenant::text and x.value->>'partnerId' = v_partner_id
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.partner_portal_snapshot() from public, anon, authenticated, service_role;
grant execute on function public.partner_portal_snapshot() to authenticated;

commit;
