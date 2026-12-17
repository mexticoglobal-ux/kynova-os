-- Link the internal AI spend ceiling to the exact commercial billing period.
-- Manual UTC-month budgets remain available only for explicitly provisioned, unsubscribed test tenants.

alter table public.ai_budget_periods
  add column id uuid not null default gen_random_uuid(),
  add column billing_period_id uuid;

alter table public.ai_reservations add column budget_period_id uuid;
update public.ai_reservations r
   set budget_period_id = b.id
  from public.ai_budget_periods b
 where b.tenant_id = r.tenant_id and b.period_start = r.period_start;
alter table public.ai_reservations alter column budget_period_id set not null;

alter table public.ai_reservations drop constraint ai_reservations_tenant_id_period_start_fkey;
alter table public.ai_budget_periods drop constraint ai_budget_periods_pkey;
alter table public.ai_budget_periods add constraint ai_budget_periods_pkey primary key (tenant_id, id);
alter table public.ai_budget_periods add constraint ai_budget_periods_tenant_id_billing_period_id_fkey
  foreign key (tenant_id, billing_period_id) references public.billing_periods (tenant_id, id) on delete cascade;
alter table public.ai_reservations add constraint ai_reservations_tenant_id_budget_period_id_fkey
  foreign key (tenant_id, budget_period_id) references public.ai_budget_periods (tenant_id, id) on delete cascade;

create unique index ai_budget_periods_manual_month_unique on public.ai_budget_periods (tenant_id, period_start) where billing_period_id is null;
create unique index ai_budget_periods_billing_period_unique on public.ai_budget_periods (tenant_id, billing_period_id) where billing_period_id is not null;

-- Existing subscription grants become budgets when this migration is applied.
insert into public.ai_budget_periods (tenant_id, period_start, billing_period_id, limit_micros, max_calls)
select g.tenant_id, date_trunc('month', b.starts_at at time zone 'utc')::date, b.id, g.micros, g.calls
  from public.ai_allocation_grants g
  join public.billing_periods b on b.tenant_id = g.tenant_id and b.id = g.period_id
 where g.kind = 'included'
on conflict (tenant_id, billing_period_id) where billing_period_id is not null do nothing;

create or replace function public.reserve_ai_budget(p_tenant uuid, p_requested_by uuid, p_purpose text, p_estimate_micros bigint, p_idempotency_key text, p_ttl_seconds int default 300)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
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

  -- A paid subscription always uses its exact active period. No paid period means no AI allowance.
  select b.id, b.period_start into v_budget_id, v_period
    from public.subscriptions s
    join public.billing_periods bp on bp.tenant_id = s.tenant_id and bp.starts_at <= now() and bp.ends_at > now()
    join public.ai_budget_periods b on b.tenant_id = bp.tenant_id and b.billing_period_id = bp.id
   where s.tenant_id = p_tenant and s.status in ('active', 'cancel_at_period_end')
   order by bp.starts_at desc limit 1;

  if v_budget_id is null then
    -- Do not let a subscription (including pending or ended) fall back to a manually assigned test-month budget.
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
  on conflict (tenant_id, idempotency_key) do nothing
  returning id into v_id;

  if v_id is null then
    select * into v_existing from public.ai_reservations where tenant_id = p_tenant and idempotency_key = p_idempotency_key;
    if v_existing.amount_micros <> p_estimate_micros or v_existing.purpose_id <> p_purpose then
      raise exception 'idempotency key reused for a different request' using errcode = '23505';
    end if;
    return jsonb_build_object('ok', v_existing.status = 'held', 'reason', case when v_existing.status = 'held' then null else 'already_closed' end,
      'reservationId', v_existing.id, 'status', v_existing.status, 'expiresAt', v_existing.expires_at, 'periodStart', v_existing.period_start,
      'billingPeriodId', v_existing.budget_period_id, 'repeated', true);
  end if;

  update public.ai_budget_periods
     set reserved_micros = reserved_micros + p_estimate_micros, calls_used = calls_used + 1, updated_at = now()
   where id = v_budget_id and tenant_id = p_tenant
     and reserved_micros + unreconciled_micros + spent_micros + p_estimate_micros <= limit_micros
     and (max_calls is null or calls_used < max_calls)
  returning * into v_row;
  if not found then
    delete from public.ai_reservations where id = v_id;
    if exists (select 1 from public.ai_budget_periods where id = v_budget_id and tenant_id = p_tenant and max_calls is not null and calls_used >= max_calls) then
      return jsonb_build_object('ok', false, 'reason', 'call_limit_reached');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'budget_exceeded');
  end if;
  return jsonb_build_object('ok', true, 'reservationId', v_id, 'status', 'held', 'expiresAt', v_expires,
    'periodStart', v_period, 'billingPeriodId', v_budget_id, 'repeated', false);
end;
$$;

create or replace function public.settle_ai_budget(p_reservation uuid, p_attempts jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.ai_reservations; v_actual bigint; v_over bigint; v_billable int;
begin
  select * into r from public.ai_reservations where id = p_reservation for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status = 'settled' then return jsonb_build_object('ok', true, 'reservationId', r.id, 'status', r.status, 'settledMicros', r.settled_micros, 'overageMicros', r.overage_micros, 'repeated', true); end if;
  if r.status not in ('held', 'expired_unreconciled') then raise exception 'reservation is closed' using errcode = '23514'; end if;
  if p_attempts is null or jsonb_typeof(p_attempts) <> 'array' or jsonb_array_length(p_attempts) > 20 then raise exception 'invalid attempts' using errcode = '22023'; end if;
  if r.status = 'expired_unreconciled' and jsonb_array_length(p_attempts) = 0 then raise exception 'reconciling an expired reservation needs the attempts the provider reported' using errcode = '22023'; end if;
  insert into public.ai_usage_attempts (tenant_id, reservation_id, attempt_no, attempt_role, provider, model, input_tokens, output_tokens, cost_micros, billable)
  select r.tenant_id, r.id, a.attempt_no, a.role, a.provider, a.model, coalesce(a.input_tokens, 0), coalesce(a.output_tokens, 0), coalesce(a.cost_micros, 0), a.billable
    from jsonb_to_recordset(p_attempts) as a(attempt_no int, role text, provider text, model text, input_tokens bigint, output_tokens bigint, cost_micros bigint, billable boolean)
  on conflict (reservation_id, attempt_no) do nothing;
  select coalesce(sum(cost_micros) filter (where billable), 0), count(*) filter (where billable) into v_actual, v_billable from public.ai_usage_attempts where reservation_id = r.id;
  v_over := greatest(0, v_actual - r.amount_micros);
  update public.ai_budget_periods set reserved_micros = reserved_micros - case when r.status = 'held' then r.amount_micros else 0 end,
    unreconciled_micros = unreconciled_micros - case when r.status = 'expired_unreconciled' then r.amount_micros else 0 end,
    spent_micros = spent_micros + v_actual, calls_used = calls_used + greatest(0, v_billable - 1), updated_at = now()
   where tenant_id = r.tenant_id and id = r.budget_period_id;
  update public.ai_reservations set status = 'settled', settled_micros = v_actual, overage_micros = v_over, closed_at = now() where id = r.id;
  return jsonb_build_object('ok', true, 'reservationId', r.id, 'status', 'settled', 'settledMicros', v_actual, 'overageMicros', v_over, 'repeated', false);
end; $$;

create or replace function public.release_ai_budget(p_reservation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.ai_reservations;
begin
  select * into r from public.ai_reservations where id = p_reservation for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'held' then raise exception 'only a held reservation can be released' using errcode = '23514'; end if;
  if exists (select 1 from public.ai_usage_attempts where reservation_id = r.id) then raise exception 'attempts were recorded: settle it instead' using errcode = '23514'; end if;
  update public.ai_budget_periods set reserved_micros = reserved_micros - r.amount_micros, calls_used = greatest(0, calls_used - 1), updated_at = now() where tenant_id = r.tenant_id and id = r.budget_period_id;
  update public.ai_reservations set status = 'released', closed_at = now() where id = r.id;
  return jsonb_build_object('ok', true, 'reservationId', r.id, 'status', 'released');
end; $$;

create or replace function public.write_off_ai_reservation(p_reservation uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r public.ai_reservations;
begin
  select * into r from public.ai_reservations where id = p_reservation for update;
  if r.id is null then raise exception 'not found' using errcode = 'P0002'; end if;
  if r.status <> 'expired_unreconciled' then raise exception 'only an expired, unreconciled reservation can be written off' using errcode = '23514'; end if;
  if p_note is null or char_length(btrim(p_note)) not between 10 and 500 then raise exception 'a written reason of 10 to 500 characters is required' using errcode = '22023'; end if;
  update public.ai_budget_periods set unreconciled_micros = unreconciled_micros - r.amount_micros, updated_at = now() where tenant_id = r.tenant_id and id = r.budget_period_id;
  update public.ai_reservations set status = 'written_off', note = btrim(p_note), closed_at = now() where id = r.id;
  perform private.log_action(r.tenant_id, 'ai.budget.written_off', 3::smallint, 'Se canceló una reserva de IA vencida sin liquidación', btrim(p_note), p_actor_type => 'system');
  return jsonb_build_object('ok', true, 'reservationId', r.id, 'status', 'written_off');
end; $$;

create or replace function public.assign_ai_budget(p_tenant uuid, p_period date, p_limit_micros bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rows int;
begin
  if p_period is null or p_period <> date_trunc('month', p_period)::date then raise exception 'the period is the first day of a month' using errcode = '23514'; end if;
  if p_limit_micros is null or p_limit_micros < 0 then raise exception 'invalid limit' using errcode = '22023'; end if;
  insert into public.ai_budget_periods (tenant_id, period_start, limit_micros) values (p_tenant, p_period, p_limit_micros)
  on conflict (tenant_id, period_start) where billing_period_id is null do update
    set limit_micros = excluded.limit_micros, assigned_at = now(), updated_at = now()
    where public.ai_budget_periods.reserved_micros + public.ai_budget_periods.unreconciled_micros + public.ai_budget_periods.spent_micros <= excluded.limit_micros;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'the limit cannot be below what is already committed' using errcode = '23514'; end if;
end; $$;

create or replace function public.assign_ai_call_cap(p_tenant uuid, p_period date, p_max_calls int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_rows int;
begin
  if p_period is null or p_period <> date_trunc('month', p_period)::date then raise exception 'the period is the first day of a month' using errcode = '23514'; end if;
  if p_max_calls is not null and p_max_calls < 0 then raise exception 'invalid cap' using errcode = '22023'; end if;
  update public.ai_budget_periods set max_calls = p_max_calls, updated_at = now()
   where tenant_id = p_tenant and period_start = p_period and billing_period_id is null and (p_max_calls is null or calls_used <= p_max_calls);
  get diagnostics v_rows = row_count;
  if v_rows = 0 then raise exception 'assign the manual test period budget first, and a cap cannot be below the calls already used' using errcode = '23514'; end if;
end; $$;

create or replace function public.expire_ai_reservations()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; v_count int := 0;
begin
  for r in select id, tenant_id, budget_period_id, amount_micros from public.ai_reservations where status = 'held' and expires_at < now() order by expires_at for update skip locked loop
    update public.ai_budget_periods set reserved_micros = reserved_micros - r.amount_micros, unreconciled_micros = unreconciled_micros + r.amount_micros, updated_at = now()
     where tenant_id = r.tenant_id and id = r.budget_period_id;
    update public.ai_reservations set status = 'expired_unreconciled' where id = r.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end; $$;

create or replace function private.apply_confirmed_payment(p_event uuid)
returns text language plpgsql set search_path = '' as $$
declare
  e public.payment_events;
  s public.subscriptions;
  v_cycle public.subscription_cycles;
  v_cycle_id uuid;
  v_index int;
  v_anchor date;
  v_start timestamptz;
  v_end timestamptz;
  v_until timestamptz;
  v_latest_start timestamptz;
  v_period uuid;
  v_plan public.plan_versions;
  v_obligation text;
begin
  select * into e from public.payment_events where id = p_event;
  select * into s from public.subscriptions where id = e.subscription_id;
  select * into v_cycle from public.subscription_cycles where subscription_id = s.id order by cycle_index desc limit 1;
  if not found then
    v_obligation := 'first_activation';
  else
    select max(ends_at) into v_until from public.billing_periods where cycle_id = v_cycle.id;
    select starts_at into v_latest_start from public.billing_periods where cycle_id = v_cycle.id order by period_index desc limit 1;
    if e.confirmed_at < v_cycle.activated_at then v_obligation := 'late';
    elsif e.confirmed_at <= v_until then
      if s.status = 'cancel_at_period_end' then
        update public.payment_events set status = 'rejected', reason = 'renewal_after_cancellation', obligation = 'renewal' where id = e.id;
        return 'rejected';
      end if;
      v_obligation := case when e.confirmed_at < v_latest_start then 'paid_ahead' else 'renewal' end;
    else v_obligation := 'reactivation';
    end if;
  end if;
  if v_obligation in ('late', 'paid_ahead') then
    update public.payment_events set status = 'pending', obligation = v_obligation,
      reason = case v_obligation when 'late' then 'confirmed_before_current_cycle' else 'paid_ahead_policy_pending' end where id = e.id;
    return 'held';
  end if;
  if v_obligation = 'renewal' then
    v_cycle_id := v_cycle.id;
    select count(*) into v_index from public.billing_periods where cycle_id = v_cycle.id;
    select b.ends_at into v_end from private.cycle_period_bounds(v_cycle.anchor_date, s.timezone, v_cycle.activated_at, v_index) b;
    v_start := v_until;
  else
    v_index := 0;
    v_anchor := (e.confirmed_at at time zone s.timezone)::date;
    insert into public.subscription_cycles (tenant_id, subscription_id, cycle_index, anchor_date, activated_at, activation_provider, activation_payment_id)
    values (s.tenant_id, s.id, coalesce(v_cycle.cycle_index + 1, 0), v_anchor, e.confirmed_at, e.provider, e.payment_id) returning id into v_cycle_id;
    select b.starts_at, b.ends_at into v_start, v_end from private.cycle_period_bounds(v_anchor, s.timezone, e.confirmed_at, 0) b;
  end if;
  select * into v_plan from public.plan_versions where id = s.plan_version_id;
  insert into public.billing_periods (tenant_id, cycle_id, period_index, starts_at, ends_at, plan_version_id)
  values (s.tenant_id, v_cycle_id, v_index, v_start, v_end, s.plan_version_id) returning id into v_period;
  insert into public.ai_allocation_grants (tenant_id, period_id, kind, provider, payment_id, concept, micros, calls)
  values (s.tenant_id, v_period, 'included', e.provider, e.payment_id, e.concept, v_plan.included_micros, v_plan.included_calls);
  insert into public.ai_budget_periods (tenant_id, period_start, billing_period_id, limit_micros, max_calls)
  values (s.tenant_id, date_trunc('month', v_start at time zone 'utc')::date, v_period, v_plan.included_micros, v_plan.included_calls);
  update public.payment_events set status = 'applied', reason = null, obligation = v_obligation, period_id = v_period, applied_at = now() where id = e.id;
  if s.status = 'pending' or (s.status = 'cancel_at_period_end' and v_obligation = 'reactivation') then update public.subscriptions set status = 'active' where id = s.id; end if;
  return 'applied';
end; $$;

revoke execute on function public.reserve_ai_budget(uuid, uuid, text, bigint, text, int), public.settle_ai_budget(uuid, jsonb), public.release_ai_budget(uuid),
  public.write_off_ai_reservation(uuid, text), public.assign_ai_budget(uuid, date, bigint), public.assign_ai_call_cap(uuid, date, int), public.expire_ai_reservations(),
  private.apply_confirmed_payment(uuid) from public, anon, authenticated, service_role;
grant execute on function public.reserve_ai_budget(uuid, uuid, text, bigint, text, int), public.settle_ai_budget(uuid, jsonb), public.release_ai_budget(uuid),
  public.write_off_ai_reservation(uuid, text), public.assign_ai_budget(uuid, date, bigint), public.assign_ai_call_cap(uuid, date, int), public.expire_ai_reservations() to service_role;

