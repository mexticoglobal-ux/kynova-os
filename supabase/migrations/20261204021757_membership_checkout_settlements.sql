-- KYNOVA membership collections (ADR-0041, extends ADR-0037): the checkout ORDER stored before any provider is called, and the SETTLEMENT ledger of the money a provider reports.
-- This is money companies pay TO KYNOVA for their membership. What a company collects from ITS OWN customers is a different thing (other payee, other credentials) and has no table here.
--   * membership_orders: one opaque reference per checkout, bound to company + subscription + plan version, with the EXACT amount expected (and, for on-chain payments, token, chain,
--     receiving wallet and token amount). A provider's notification never names the company, the subscription or the price: they come from this row.
--   * membership_settlements: append-only. One row per verified provider event that moves money: the payment (gross, currency, provider fee and net when the provider reports them), refunds,
--     chargebacks and reversals. Money that arrived but does not match the order is ALSO recorded ('mismatch', 'duplicate_order_payment') so it can be reconciled and returned; it grants nothing.
--   * A matching payment is handed to public.apply_payment_event (the existing subscription ledger) in the same transaction. Nothing else grants access: not a browser return, not this table.
--   * Adjustments are recorded and NOTHING is revoked automatically: what a refund or chargeback does to access is a pending commercial decision.
-- Everything is written through server-only functions (service_role). Owners and administrators of a company read their own rows; nobody writes a table directly.
--
-- Depends on the subscriptions foundation. Applied only to development project kynova-spike-desechable on 2026-12-03 Costa Rica time (remote migration version 20261204021757). Not applied to production.
-- Reversal plan (development only, destroys these records): drop view public.membership_reconciliation; drop functions public.create_membership_order, apply_membership_payment,
-- record_membership_adjustment; drop tables public.membership_settlements, public.membership_orders.

create table public.membership_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  subscription_id uuid not null,
  plan_version_id uuid not null references public.plan_versions (id),
  plan_code text not null check (plan_code ~ '^[a-z][a-z0-9._-]{0,59}$'),
  provider text not null check (provider in ('makapay', 'paypal', 'tilopay', 'dlocal')),
  order_ref text not null unique check (order_ref ~ '^kv_[A-Za-z0-9_-]{24,64}$'),
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  asset_token text check (asset_token is null or asset_token ~ '^(native|0x[a-fA-F0-9]{40})$'),
  asset_chain_id text check (asset_chain_id is null or asset_chain_id ~ '^[0-9]{1,12}$'),
  asset_merchant text check (asset_merchant is null or asset_merchant ~ '^0x[a-fA-F0-9]{40}$'),
  asset_amount text check (asset_amount is null or asset_amount ~ '^(0|[1-9][0-9]{0,11})(\.[0-9]{1,8})?$'),
  status text not null default 'open' check (status in ('open', 'paid', 'cancelled')),
  paid_payment_id text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, subscription_id) references public.subscriptions (tenant_id, id) on delete cascade,
  check (provider <> 'makapay' or (asset_token is not null and asset_chain_id is not null and asset_merchant is not null and asset_amount is not null))
);
create index membership_orders_tenant_idx on public.membership_orders (tenant_id, created_at desc);

create table public.membership_settlements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null,
  order_id uuid not null,
  provider text not null check (provider in ('makapay', 'paypal', 'tilopay', 'dlocal')),
  external_event_id text not null check (char_length(external_event_id) between 1 and 200),
  payment_id text not null check (char_length(payment_id) between 1 and 200),
  kind text not null check (kind in ('payment', 'refund', 'chargeback', 'reversal')),
  -- positive amounts; the kind gives the sign. Null only for on-chain money that does not match the order (its value in the order's currency is unknown).
  gross_minor bigint check (gross_minor is null or gross_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  -- what the provider reports; null means "not reported", never zero
  fee_minor bigint check (fee_minor is null or fee_minor >= 0),
  net_minor bigint check (net_minor is null or net_minor >= 0),
  asset_token text,
  asset_amount text,
  occurred_at timestamptz not null,
  disposition text not null check (disposition in ('applied', 'held', 'rejected', 'mismatch', 'duplicate_order_payment', 'recorded')),
  reason text check (reason is null or char_length(reason) <= 200),
  period_starts_at timestamptz,
  content_hash text not null check (char_length(content_hash) between 1 and 128),
  created_at timestamptz not null default now(),
  unique (provider, external_event_id),
  check (fee_minor is null or gross_minor is null or net_minor = gross_minor - fee_minor),
  foreign key (tenant_id, order_id) references public.membership_orders (tenant_id, id) on delete cascade
);
create unique index membership_settlements_one_payment on public.membership_settlements (provider, payment_id) where kind = 'payment';
create index membership_settlements_order_idx on public.membership_settlements (tenant_id, order_id);

create trigger membership_orders_protect_tenant before update on public.membership_orders for each row execute function private.protect_identity();
create trigger membership_orders_touch before update on public.membership_orders for each row execute function private.touch_updated_at();

alter table public.membership_orders enable row level security;
alter table public.membership_settlements enable row level security;
revoke all on table public.membership_orders, public.membership_settlements from public, anon, authenticated, service_role;
grant select on table public.membership_orders, public.membership_settlements to authenticated;
create policy membership_orders_select on public.membership_orders for select to authenticated using ((select private.is_admin(tenant_id)));
create policy membership_settlements_select on public.membership_settlements for select to authenticated using ((select private.is_admin(tenant_id)));

-- Stores the order BEFORE any provider is called. The plan code must be the one of the subscription's own plan version, so a cheaper price can never pay a dearer plan.
create function public.create_membership_order(
  p_tenant uuid, p_subscription uuid, p_provider text, p_order_ref text, p_plan_code text, p_amount_minor bigint, p_currency text, p_asset jsonb, p_expires_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.subscriptions;
  v_code text;
  v_id uuid;
begin
  if p_expires_at is null or p_expires_at <= now() or p_expires_at > now() + interval '7 days' then raise exception 'invalid expiry' using errcode = '22023'; end if;
  select * into s from public.subscriptions where id = p_subscription and tenant_id = p_tenant for update;
  if not found or s.status = 'ended' then raise exception 'subscription not found' using errcode = '42501'; end if;
  select code into v_code from public.plan_versions where id = s.plan_version_id;
  if v_code is distinct from p_plan_code then raise exception 'plan does not match the subscription' using errcode = '22023'; end if;
  insert into public.membership_orders (tenant_id, subscription_id, plan_version_id, plan_code, provider, order_ref, amount_minor, currency, asset_token, asset_chain_id, asset_merchant, asset_amount, expires_at)
  values (p_tenant, p_subscription, s.plan_version_id, v_code, p_provider, p_order_ref, p_amount_minor, p_currency,
          p_asset->>'token', p_asset->>'chainId', p_asset->>'merchant', p_asset->>'amount', p_expires_at)
  returning id into v_id;
  return v_id;
end;
$$;

-- What a settlement row answers to the server (never to a browser).
create function private.membership_answer(p_row public.membership_settlements, p_duplicate boolean)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'duplicate', p_duplicate, 'disposition', p_row.disposition, 'reason', p_row.reason, 'tenantId', p_row.tenant_id, 'paymentId', p_row.payment_id, 'kind', p_row.kind,
    'grossMinor', p_row.gross_minor, 'currency', p_row.currency, 'occurredAt', p_row.occurred_at, 'periodStartsAt', p_row.period_starts_at,
    'planCode', (select o.plan_code from public.membership_orders o where o.id = p_row.order_id),
    'fullyReversed', coalesce((
      select sum(a.gross_minor) from public.membership_settlements a where a.provider = p_row.provider and a.payment_id = p_row.payment_id and a.kind <> 'payment' and a.disposition = 'recorded'
    ), 0) >= coalesce((select p.gross_minor from public.membership_settlements p where p.provider = p_row.provider and p.payment_id = p_row.payment_id and p.kind = 'payment'), 9223372036854775807)
  );
$$;

-- A payment a provider confirmed, AFTER the server verified the notification's origin. Everything about who and how much comes from the stored order.
-- For on-chain orders p_amount_minor is ignored and token, chain, wallet and token amount must be exactly the ordered ones.
create function public.apply_membership_payment(
  p_provider text, p_order_ref text, p_external_event_id text, p_payment_id text, p_amount_minor bigint, p_currency text, p_asset jsonb, p_fee_minor bigint, p_confirmed_at timestamptz, p_content_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.membership_orders;
  x public.membership_settlements;
  v_chain boolean;
  v_gross bigint;
  v_currency text;
  v_disposition text;
  v_reason text;
  v_period timestamptz;
  v_ledger jsonb;
begin
  if p_external_event_id is null or p_payment_id is null or p_confirmed_at is null or p_content_hash is null then raise exception 'invalid payment' using errcode = '22023'; end if;
  select * into o from public.membership_orders where order_ref = p_order_ref and provider = p_provider for update;
  if not found then return jsonb_build_object('duplicate', false, 'disposition', 'unknown_order'); end if;

  select * into x from public.membership_settlements where provider = p_provider and external_event_id = p_external_event_id;
  if found then
    if x.order_id = o.id and x.content_hash = p_content_hash then return private.membership_answer(x, true); end if;
    return jsonb_build_object('duplicate', false, 'disposition', 'conflict', 'reason', 'event_id_reused_with_different_data');
  end if;
  select * into x from public.membership_settlements where provider = p_provider and payment_id = p_payment_id and kind = 'payment';
  if found then
    if x.order_id = o.id then return private.membership_answer(x, true); end if;
    return jsonb_build_object('duplicate', false, 'disposition', 'conflict', 'reason', 'payment_id_reused_for_another_order');
  end if;

  v_chain := o.asset_token is not null;
  if v_chain then
    if p_asset is null or lower(coalesce(p_asset->>'token', '')) <> lower(o.asset_token) or coalesce(p_asset->>'chainId', '') <> o.asset_chain_id
       or lower(coalesce(p_asset->>'merchant', '')) <> lower(o.asset_merchant) or coalesce(p_asset->>'amount', '') !~ '^[0-9]{1,12}(\.[0-9]{1,8})?$' then
      v_reason := 'asset_does_not_match_order';
    elsif (p_asset->>'amount')::numeric <> o.asset_amount::numeric then
      v_reason := 'asset_does_not_match_order';
    end if;
    v_gross := case when v_reason is null then o.amount_minor end;
    v_currency := o.currency;
  else
    if p_amount_minor is null or p_amount_minor <= 0 or p_currency is null or p_currency !~ '^[A-Z]{3}$' then raise exception 'invalid amount' using errcode = '22023'; end if;
    if p_amount_minor <> o.amount_minor or p_currency <> o.currency then v_reason := 'amount_or_currency_does_not_match_order'; end if;
    v_gross := p_amount_minor;
    v_currency := p_currency;
  end if;
  if p_fee_minor is not null and (p_fee_minor < 0 or (v_gross is not null and p_fee_minor > v_gross)) then raise exception 'invalid fee' using errcode = '22023'; end if;

  if v_reason is null and o.status = 'cancelled' then v_reason := 'order_cancelled'; end if;
  if v_reason is null and p_confirmed_at > o.expires_at then v_reason := 'confirmed_after_order_expired'; end if;
  if v_reason is null and p_confirmed_at < o.created_at - interval '5 minutes' then v_reason := 'confirmed_before_order_existed'; end if;

  if v_reason is not null then
    v_disposition := 'mismatch';
  elsif o.status = 'paid' then
    v_disposition := 'duplicate_order_payment';
    v_reason := 'order_already_paid';
  else
    v_ledger := public.apply_payment_event(p_provider, p_external_event_id, 'payment_confirmed', p_payment_id, 'included', o.tenant_id, o.subscription_id, p_confirmed_at, p_content_hash);
    v_disposition := case v_ledger->>'status' when 'applied' then 'applied' when 'rejected' then 'rejected' else 'held' end;
    v_reason := v_ledger->>'reason';
    select b.starts_at into v_period from public.payment_events e join public.billing_periods b on b.id = e.period_id where e.provider = p_provider and e.external_event_id = p_external_event_id;
    update public.membership_orders set status = 'paid', paid_payment_id = p_payment_id where id = o.id;
  end if;

  insert into public.membership_settlements (tenant_id, order_id, provider, external_event_id, payment_id, kind, gross_minor, currency, fee_minor, net_minor, asset_token, asset_amount, occurred_at, disposition, reason, period_starts_at, content_hash)
  values (o.tenant_id, o.id, p_provider, p_external_event_id, p_payment_id, 'payment', v_gross, v_currency, p_fee_minor, v_gross - p_fee_minor, p_asset->>'token', p_asset->>'amount', p_confirmed_at, v_disposition, v_reason, v_period, p_content_hash)
  returning * into x;
  return private.membership_answer(x, false);
end;
$$;

-- A refund, chargeback or reversal of a recorded payment. Recorded for reconciliation; access is NOT changed here.
create function public.record_membership_adjustment(
  p_provider text, p_external_event_id text, p_payment_id text, p_kind text, p_amount_minor bigint, p_currency text, p_occurred_at timestamptz, p_content_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.membership_settlements;
  x public.membership_settlements;
  v_taken bigint;
  v_disposition text := 'recorded';
  v_reason text;
begin
  if p_external_event_id is null or p_payment_id is null or p_occurred_at is null or p_content_hash is null or p_kind is null or p_kind not in ('refund', 'chargeback', 'reversal')
     or p_amount_minor is null or p_amount_minor <= 0 or p_currency is null or p_currency !~ '^[A-Z]{3}$' then raise exception 'invalid adjustment' using errcode = '22023'; end if;
  select * into p from public.membership_settlements where provider = p_provider and payment_id = p_payment_id and kind = 'payment';
  if not found then return jsonb_build_object('duplicate', false, 'disposition', 'unknown_payment'); end if;
  -- serializes the adjustments of one order
  perform 1 from public.membership_orders where id = p.order_id for update;

  select * into x from public.membership_settlements where provider = p_provider and external_event_id = p_external_event_id;
  if found then
    if x.order_id = p.order_id and x.content_hash = p_content_hash then return private.membership_answer(x, true); end if;
    return jsonb_build_object('duplicate', false, 'disposition', 'conflict', 'reason', 'event_id_reused_with_different_data');
  end if;

  select coalesce(sum(gross_minor), 0) into v_taken from public.membership_settlements where provider = p_provider and payment_id = p_payment_id and kind <> 'payment' and disposition = 'recorded';
  if p.gross_minor is null or p_currency <> p.currency then
    v_disposition := 'mismatch'; v_reason := 'currency_does_not_match_payment';
  elsif v_taken + p_amount_minor > p.gross_minor then
    v_disposition := 'mismatch'; v_reason := 'adjustments_exceed_payment';
  end if;

  insert into public.membership_settlements (tenant_id, order_id, provider, external_event_id, payment_id, kind, gross_minor, currency, occurred_at, disposition, reason, period_starts_at, content_hash)
  values (p.tenant_id, p.order_id, p_provider, p_external_event_id, p_payment_id, p_kind, p_amount_minor, p_currency, p_occurred_at, v_disposition, v_reason, p.period_starts_at, p_content_hash)
  returning * into x;
  return private.membership_answer(x, false);
end;
$$;

-- One line per payment: gross, currency, provider fee, net, what came back, company, plan and the source event. Runs with the reader's own permissions.
create view public.membership_reconciliation with (security_invoker = true) as
select o.tenant_id, o.order_ref, o.provider, o.plan_code, o.status as order_status, o.amount_minor as ordered_minor, o.currency as ordered_currency,
       s.payment_id, s.external_event_id as source_event_id, s.disposition, s.reason, s.gross_minor, s.currency, s.fee_minor, s.net_minor, s.asset_token, s.asset_amount,
       s.occurred_at as confirmed_at, s.period_starts_at,
       coalesce(sum(a.gross_minor) filter (where a.kind = 'refund' and a.disposition = 'recorded'), 0)::bigint as refunded_minor,
       coalesce(sum(a.gross_minor) filter (where a.kind = 'chargeback' and a.disposition = 'recorded'), 0)::bigint as charged_back_minor,
       coalesce(sum(a.gross_minor) filter (where a.kind = 'reversal' and a.disposition = 'recorded'), 0)::bigint as reversed_minor
from public.membership_orders o
join public.membership_settlements s on s.order_id = o.id and s.kind = 'payment'
left join public.membership_settlements a on a.provider = s.provider and a.payment_id = s.payment_id and a.kind <> 'payment'
group by o.id, s.id;
revoke all on table public.membership_reconciliation from public, anon, authenticated, service_role;
grant select on table public.membership_reconciliation to authenticated;

revoke execute on function
  private.membership_answer(public.membership_settlements, boolean),
  public.create_membership_order(uuid, uuid, text, text, text, bigint, text, jsonb, timestamptz),
  public.apply_membership_payment(text, text, text, text, bigint, text, jsonb, bigint, timestamptz, text),
  public.record_membership_adjustment(text, text, text, text, bigint, text, timestamptz, text)
  from public, anon, authenticated, service_role;
grant execute on function
  public.create_membership_order(uuid, uuid, text, text, text, bigint, text, jsonb, timestamptz),
  public.apply_membership_payment(text, text, text, text, bigint, text, jsonb, bigint, timestamptz, text),
  public.record_membership_adjustment(text, text, text, text, bigint, text, timestamptz, text)
  to service_role;
