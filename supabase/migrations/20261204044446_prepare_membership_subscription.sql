-- Create or reuse a pending/current subscription through the authenticated checkout path.
-- The server has already checked that the caller is an owner/admin of p_tenant.
create function public.prepare_membership_subscription(p_tenant uuid, p_plan_code text, p_timezone text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_plan uuid;
  v_existing uuid;
  v_existing_plan text;
  v_status text;
  v_tenant_status text;
  v_id uuid;
begin
  if p_plan_code is null or p_plan_code not in ('starter', 'professional', 'business') then raise exception 'invalid self-serve plan' using errcode = '22023'; end if;
  if p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then raise exception 'invalid time zone' using errcode = '22023'; end if;
  select status into v_tenant_status from public.tenants where id = p_tenant for update;
  if v_tenant_status is distinct from 'active' then raise exception 'company not found or not active' using errcode = '42501'; end if;
  select s.id, pv.code, s.status into v_existing, v_existing_plan, v_status
    from public.subscriptions s join public.plan_versions pv on pv.id = s.plan_version_id
   where s.tenant_id = p_tenant and s.status <> 'ended' for update of s;
  if v_existing is not null then
    if v_existing_plan is distinct from p_plan_code then raise exception 'plan change requires review' using errcode = '23514'; end if;
    return v_existing;
  end if;
  select id into v_plan from public.plan_versions where code = p_plan_code and version = 1;
  if v_plan is null then raise exception 'self-serve plan is not configured' using errcode = '23514'; end if;
  insert into public.subscriptions (tenant_id, plan_version_id, timezone) values (p_tenant, v_plan, p_timezone) returning id into v_id;
  return v_id;
end; $$;
revoke all on function public.prepare_membership_subscription(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.prepare_membership_subscription(uuid, text, text) to service_role;
