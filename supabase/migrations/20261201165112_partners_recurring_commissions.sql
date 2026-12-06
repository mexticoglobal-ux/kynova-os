-- Durable, tenant-isolated snapshot for the Partners reducer.
-- The pure engine remains the source of business rules; this first persistence
-- layer stores one atomic company snapshot so concurrent updates cannot lose
-- referrals, monthly commissions, adjustments, payouts, or audit history.

begin;

create table public.partner_program_states (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  state jsonb not null,
  revision bigint not null default 0 check (revision >= 0),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint partner_program_states_shape check (
    jsonb_typeof(state) = 'object'
    and pg_column_size(state) < 1048576
    and jsonb_typeof(state->'programs') = 'array'
    and jsonb_typeof(state->'partners') = 'array'
    and jsonb_typeof(state->'clicks') = 'array'
    and jsonb_typeof(state->'clients') = 'array'
    and jsonb_typeof(state->'commissions') = 'array'
    and jsonb_typeof(state->'adjustments') = 'array'
    and jsonb_typeof(state->'payouts') = 'array'
    and jsonb_typeof(state->'audit') = 'array'
    and jsonb_typeof(state->'sequence') = 'number'
  )
);

alter table public.partner_program_states enable row level security;
revoke all on table public.partner_program_states from public, anon, authenticated, service_role;
grant select on table public.partner_program_states to authenticated;

create policy partner_program_states_select on public.partner_program_states
  for select to authenticated using ((select private.is_member(tenant_id)));

create or replace function public.save_partner_program_state(
  p_tenant uuid,
  p_state jsonb,
  p_expected_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_revision bigint;
  v_key text;
begin
  if v_user is null or not private.can_write(p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_expected_revision is null or p_expected_revision < 0
     or p_state is null or jsonb_typeof(p_state) <> 'object'
     or pg_column_size(p_state) >= 1048576 then
    raise exception 'invalid partner state' using errcode = '22023';
  end if;
  if jsonb_typeof(p_state->'sequence') <> 'number' then
    raise exception 'invalid partner state' using errcode = '22023';
  end if;

  foreach v_key in array array['programs','partners','clicks','clients','commissions','adjustments','payouts','audit'] loop
    if jsonb_typeof(p_state->v_key) <> 'array'
       or exists (
         select 1 from jsonb_array_elements(p_state->v_key) as entry(value)
         where jsonb_typeof(entry.value) <> 'object'
            or entry.value->>'tenantId' is distinct from p_tenant::text
       ) then
      raise exception 'invalid or cross-tenant partner state' using errcode = '22023';
    end if;
  end loop;

  select revision into v_revision
  from public.partner_program_states
  where tenant_id = p_tenant
  for update;

  if not found then
    if p_expected_revision <> 0 then
      raise exception 'partner state changed' using errcode = '40001';
    end if;
    insert into public.partner_program_states (tenant_id, state, revision, created_by, updated_by)
    values (p_tenant, p_state, 1, v_user, v_user);
    v_revision := 1;
  else
    if v_revision <> p_expected_revision then
      raise exception 'partner state changed' using errcode = '40001';
    end if;
    update public.partner_program_states
       set state = p_state, revision = v_revision + 1, updated_by = v_user, updated_at = now()
     where tenant_id = p_tenant
     returning revision into v_revision;
  end if;

  return jsonb_build_object('revision', v_revision, 'state', p_state);
end;
$$;

revoke all on function public.save_partner_program_state(uuid, jsonb, bigint) from public, anon, authenticated, service_role;
grant execute on function public.save_partner_program_state(uuid, jsonb, bigint) to authenticated;

commit;
