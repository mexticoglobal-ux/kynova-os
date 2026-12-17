-- ADR-0044: paid plans have two independent AI limits: monthly model spend (micros) and NEX tasks.
-- One reservation of the controlled AI path is one NEX task. A provider attempt that may have been sent consumes
-- the task; only a known pre-send release returns it. Both counters share the same locked budget row and request key.

create table public.plan_task_limits (
  plan_version_id uuid primary key references public.plan_versions(id) on delete cascade,
  included_tasks integer not null check (included_tasks >= 0),
  created_at timestamptz not null default now()
);
alter table public.plan_task_limits enable row level security;
revoke all on table public.plan_task_limits from public, anon, authenticated, service_role;
grant select on table public.plan_task_limits to authenticated;
create policy plan_task_limits_select on public.plan_task_limits for select to authenticated using (true);

-- Align the active development catalog with the approved commercial limits. These versions have not been sold.
insert into public.plan_task_limits (plan_version_id, included_tasks)
select id, case code when 'starter' then 300 when 'professional' then 3000 when 'business' then 15000 end
from public.plan_versions where version = 1 and code in ('starter', 'professional', 'business')
on conflict (plan_version_id) do nothing;

-- New versions must declare their task allowance at creation; the older function remains for historical callers
-- and produces a zero-task version, which fails closed until explicitly versioned with an allowance.
create function public.create_plan_version_with_tasks(
  p_code text, p_version integer, p_name text, p_included_micros bigint,
  p_included_calls integer, p_internal_cost_micros bigint, p_included_tasks integer
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if p_included_tasks is null or p_included_tasks < 0 then raise exception 'invalid task limit' using errcode = '22023'; end if;
  insert into public.plan_versions (code, version, name, included_micros, included_calls, internal_cost_micros)
  values (p_code, p_version, p_name, p_included_micros, p_included_calls, p_internal_cost_micros)
  returning id into v_id;
  insert into public.plan_task_limits (plan_version_id, included_tasks) values (v_id, p_included_tasks);
  return v_id;
end; $$;
revoke all on function public.create_plan_version_with_tasks(text, integer, text, bigint, integer, bigint, integer) from public, anon, authenticated, service_role;
grant execute on function public.create_plan_version_with_tasks(text, integer, text, bigint, integer, bigint, integer) to service_role;

alter table public.ai_budget_periods
  add column max_tasks integer check (max_tasks is null or max_tasks >= 0),
  add column tasks_used integer not null default 0 check (tasks_used >= 0);
grant select (max_tasks, tasks_used) on public.ai_budget_periods to authenticated;

-- A new paid-period budget inherits the task limit from its immutable plan version.
create function private.set_ai_task_cap_from_plan()
returns trigger language plpgsql set search_path = '' as $$
declare v_tasks integer;
begin
  if new.billing_period_id is null then return new; end if;
    select ptl.included_tasks into v_tasks
    from public.billing_periods bp
    join public.plan_task_limits ptl on ptl.plan_version_id = bp.plan_version_id
   where bp.id = new.billing_period_id and bp.tenant_id = new.tenant_id;
  if not found then raise exception 'paid AI budget has no plan task limit' using errcode = '23503'; end if;
  new.max_tasks := v_tasks;
  return new;
end; $$;
revoke all on function private.set_ai_task_cap_from_plan() from public, anon, authenticated, service_role;
create trigger ai_budget_periods_set_task_cap
  before insert on public.ai_budget_periods
  for each row execute function private.set_ai_task_cap_from_plan();

create or replace function public.reserve_ai_budget(p_tenant uuid, p_requested_by uuid, p_purpose text, p_estimate_micros bigint, p_idempotency_key text, p_ttl_seconds int default 300)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_period date;
  v_budget_id uuid;
  v_existing public.ai_reservations;
  v_row public.ai_budget_periods;
  v_id uuid;
  v_expires timestamptz;
begin
  if p_requested_by is null or not private.member_can_write(p_requested_by, p_tenant) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_estimate_micros is null or p_estimate_micros <= 0 or p_estimate_micros > 1000000000000 then raise exception 'invalid estimate' using errcode = '22023'; end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 1 and 200 then raise exception 'invalid idempotency key' using errcode = '22023'; end if;
  if p_purpose is null or p_purpose !~ '^[a-z][a-z0-9._-]{0,79}$' then raise exception 'invalid purpose' using errcode = '22023'; end if;
  if p_ttl_seconds is null or p_ttl_seconds not between 30 and 3600 then raise exception 'invalid ttl' using errcode = '22023'; end if;

  select b.id, b.period_start into v_budget_id, v_period
    from public.subscriptions s
    join public.billing_periods bp on bp.tenant_id = s.tenant_id and bp.starts_at <= now() and bp.ends_at > now()
    join public.ai_budget_periods b on b.tenant_id = bp.tenant_id and b.billing_period_id = bp.id
   where s.tenant_id = p_tenant and s.status in ('active', 'cancel_at_period_end')
   order by bp.starts_at desc limit 1;

  if v_budget_id is null then
    if exists (select 1 from public.subscriptions where tenant_id = p_tenant) then
      return jsonb_build_object('ok', false, 'reason', 'no_budget');
    end if;
    v_period := private.ai_budget_period();
    select id into v_budget_id from public.ai_budget_periods
     where tenant_id = p_tenant and period_start = v_period and billing_period_id is null;
  end if;
  if v_budget_id is null then return jsonb_build_object('ok', false, 'reason', 'no_budget'); end if;

  v_expires := now() + make_interval(secs => p_ttl_seconds);
  insert into public.ai_reservations (tenant_id, period_start, budget_period_id, purpose_id, amount_micros, idempotency_key, requested_by, expires_at)
  values (p_tenant, v_period, v_budget_id, p_purpose, p_estimate_micros, p_idempotency_key, p_requested_by, v_expires)
  on conflict (tenant_id, idempotency_key) do nothing returning id into v_id;

  if v_id is null then
    select * into v_existing from public.ai_reservations where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
    if v_existing.amount_micros <> p_estimate_micros or v_existing.purpose_id <> p_purpose then raise exception 'idempotency key reused for a different request' using errcode = '23505'; end if;
    return jsonb_build_object('ok', v_existing.status = 'held', 'reason', case when v_existing.status = 'held' then null else 'already_closed' end,
      'reservationId', v_existing.id, 'status', v_existing.status, 'expiresAt', v_existing.expires_at, 'periodStart', v_existing.period_start,
      'billingPeriodId', v_existing.budget_period_id, 'repeated', true);
  end if;

  update public.ai_budget_periods
     set reserved_micros = reserved_micros + p_estimate_micros, calls_used = calls_used + 1, tasks_used = tasks_used + 1, updated_at = now()
   where id = v_budget_id and tenant_id = p_tenant
     and reserved_micros + unreconciled_micros + spent_micros + p_estimate_micros <= limit_micros
     and (max_calls is null or calls_used < max_calls)
     and (max_tasks is null or tasks_used < max_tasks)
  returning * into v_row;
  if not found then
    delete from public.ai_reservations where id = v_id;
    if exists (select 1 from public.ai_budget_periods where id = v_budget_id and tenant_id = p_tenant and max_tasks is not null and tasks_used >= max_tasks) then
      return jsonb_build_object('ok', false, 'reason', 'task_limit_reached');
    end if;
    if exists (select 1 from public.ai_budget_periods where id = v_budget_id and tenant_id = p_tenant and max_calls is not null and calls_used >= max_calls) then
      return jsonb_build_object('ok', false, 'reason', 'call_limit_reached');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'budget_exceeded');
  end if;
  return jsonb_build_object('ok', true, 'reservationId', v_id, 'status', 'held', 'expiresAt', v_expires,
    'periodStart', v_period, 'billingPeriodId', v_budget_id, 'repeated', false);
end; $$;

create or replace function public.release_ai_budget(p_reservation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.ai_reservations;
begin
  select * into r from public.ai_reservations where id = p_reservation for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'held' then raise exception 'only a held reservation can be released' using errcode = '23514'; end if;
  if exists (select 1 from public.ai_usage_attempts where reservation_id = r.id) then raise exception 'attempts were recorded: settle it instead' using errcode = '23514'; end if;
  update public.ai_budget_periods set reserved_micros = reserved_micros - r.amount_micros, calls_used = greatest(0, calls_used - 1), tasks_used = greatest(0, tasks_used - 1), updated_at = now()
   where tenant_id = r.tenant_id and id = r.budget_period_id;
  update public.ai_reservations set status = 'released', closed_at = now() where id = r.id;
  return jsonb_build_object('ok', true, 'reservationId', r.id, 'status', 'released');
end; $$;

create function public.assign_ai_task_cap(p_tenant uuid, p_period date, p_max_tasks integer)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rows integer;
begin
  if p_period is null or p_period <> date_trunc('month', p_period)::date then raise exception 'the period is the first day of a month' using errcode = '23514'; end if;
  if p_max_tasks is not null and p_max_tasks < 0 then raise exception 'invalid cap' using errcode = '22023'; end if;
  update public.ai_budget_periods set max_tasks = p_max_tasks, updated_at = now()
   where tenant_id = p_tenant and period_start = p_period and billing_period_id is null and (p_max_tasks is null or tasks_used <= p_max_tasks);
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'assign the manual test period budget first, and a cap cannot be below the tasks already used' using errcode = '23514'; end if;
end; $$;

revoke all on function public.reserve_ai_budget(uuid, uuid, text, bigint, text, integer), public.release_ai_budget(uuid), public.assign_ai_task_cap(uuid, date, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_budget(uuid, uuid, text, bigint, text, integer), public.release_ai_budget(uuid), public.assign_ai_task_cap(uuid, date, integer)
  to service_role;

