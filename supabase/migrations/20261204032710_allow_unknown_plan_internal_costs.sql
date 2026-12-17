-- Zero is a measured cost; null means the platform has not measured it yet.
alter table public.plan_versions alter column internal_cost_micros drop not null;
alter table public.plan_versions alter column internal_cost_micros drop default;

create or replace function public.create_plan_version(
  p_code text, p_version int, p_name text, p_included_micros bigint, p_included_calls int default null, p_internal_cost_micros bigint default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.plan_versions (code, version, name, included_micros, included_calls, internal_cost_micros)
  values (p_code, p_version, p_name, p_included_micros, p_included_calls, p_internal_cost_micros)
  returning id into v_id;
  return v_id;
end;
$$;
