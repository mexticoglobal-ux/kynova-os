-- Membership orders and settlements (ADR-0041): privileges and RLS, the order bound to the subscription's own plan, a payment judged against the stored order, idempotency, mismatched money kept
-- without granting anything, on-chain orders, adjustments and the reconciliation view.
-- Run with: psql -v ON_ERROR_STOP=1 -f supabase/tests/membership_payments.sql   (after 00_bootstrap.sql and every migration). Fictitious data only; no provider.
-- Actors: O owns T1; M is a plain member of T1; X owns T2. The identifiers (prefix 73000000) are exclusive to this suite: every suite shares one database in CI.

create function pg_temp.as_user(uid uuid)
returns void language plpgsql as $$
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', uid::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', uid)::text, true);
end $$;

create function pg_temp.state_of(stmt text)
returns text language plpgsql as $$
begin
  execute stmt;
  return '00000';
exception when others then
  return sqlstate;
end $$;

create function pg_temp.expect(cond boolean, msg text)
returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', msg; end if;
end $$;

-- The test switches into authenticated for isolation checks, so temporary helpers need explicit execution rights.
grant execute on function pg_temp.as_user(uuid), pg_temp.state_of(text), pg_temp.expect(boolean, text) to authenticated, service_role;

create temp table ids (name text primary key, id uuid);

insert into auth.users (id, email) values
  ('73000000-0000-4000-8000-000000000001', 'mp-o@example.test'),
  ('73000000-0000-4000-8000-000000000002', 'mp-m@example.test'),
  ('73000000-0000-4000-8000-000000000004', 'mp-x@example.test');
insert into public.tenants (id, name) values
  ('73000000-0000-4000-8000-0000000000b1', 'Membresia Uno'), ('73000000-0000-4000-8000-0000000000b2', 'Membresia Dos');
insert into public.memberships (user_id, tenant_id, role) values
  ('73000000-0000-4000-8000-000000000001', '73000000-0000-4000-8000-0000000000b1', 'owner'),
  ('73000000-0000-4000-8000-000000000002', '73000000-0000-4000-8000-0000000000b1', 'member'),
  ('73000000-0000-4000-8000-000000000004', '73000000-0000-4000-8000-0000000000b2', 'owner');

do $$
declare v_plan uuid;
begin
  set local role service_role;
  v_plan := public.create_plan_version_with_tasks('starter', 900, 'Plan de prueba', 1000000, null, null, 300);
  reset role;
  insert into ids values ('plan', v_plan);
  set local role service_role;
  v_plan := public.create_subscription('73000000-0000-4000-8000-0000000000b1', v_plan, 'America/Costa_Rica');
  reset role;
  insert into ids values ('sub1', v_plan);
end $$;

-- the server stores an order for company T1
create function pg_temp.new_order(p_ref text, p_provider text default 'paypal', p_asset jsonb default null, p_amount bigint default 24900, p_plan text default 'starter')
returns uuid language plpgsql as $$
declare r uuid; s uuid := (select id from ids where name = 'sub1');
begin
  set local role service_role;
  r := public.create_membership_order('73000000-0000-4000-8000-0000000000b1', s, p_provider, p_ref, p_plan, p_amount, 'USD', p_asset, now() + interval '1 hour');
  reset role;
  return r;
end $$;

create function pg_temp.pay(p_ref text, p_event text, p_payment text, p_amount bigint default 24900, p_currency text default 'USD', p_fee bigint default null, p_at timestamptz default now(),
  p_asset jsonb default null, p_provider text default 'paypal', p_hash text default null)
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.apply_membership_payment(p_provider, p_ref, p_event, p_payment, p_amount, p_currency, p_asset, p_fee, p_at, coalesce(p_hash, 'h-' || p_event));
  reset role;
  return r;
end $$;

create function pg_temp.adjust(p_event text, p_payment text, p_kind text, p_amount bigint, p_currency text default 'USD')
returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.record_membership_adjustment('paypal', p_event, p_payment, p_kind, p_amount, p_currency, now(), 'h-' || p_event);
  reset role;
  return r;
end $$;

-- privileges
do $$
declare t text;
begin
  foreach t in array array['membership_orders', 'membership_settlements'] loop
    perform pg_temp.expect((select relrowsecurity from pg_class where oid = ('public.' || t)::regclass), 'RLS is off on ' || t);
    perform pg_temp.expect(not has_table_privilege('anon', 'public.' || t, 'select'), 'anon reaches ' || t);
    perform pg_temp.expect(not has_table_privilege('authenticated', 'public.' || t, 'insert') and not has_table_privilege('authenticated', 'public.' || t, 'update') and not has_table_privilege('authenticated', 'public.' || t, 'delete'), 'authenticated writes ' || t);
    perform pg_temp.expect(not has_table_privilege('service_role', 'public.' || t, 'select') and not has_table_privilege('service_role', 'public.' || t, 'insert'), 'the server key reaches ' || t);
  end loop;
  foreach t in array array['public.create_membership_order(uuid, uuid, text, text, text, bigint, text, jsonb, timestamptz)',
    'public.apply_membership_payment(text, text, text, text, bigint, text, jsonb, bigint, timestamptz, text)', 'public.record_membership_adjustment(text, text, text, text, bigint, text, timestamptz, text)'] loop
    perform pg_temp.expect(has_function_privilege('service_role', t, 'execute'), 'the server cannot run ' || t);
    perform pg_temp.expect(not has_function_privilege('authenticated', t, 'execute') and not has_function_privilege('anon', t, 'execute'), t || ' is open');
  end loop;
end $$;

-- the order is bound to the subscription's own plan and company
do $$
begin
  perform pg_temp.expect(pg_temp.state_of($q$select pg_temp.new_order('kv_aaaaaaaaaaaaaaaaaaaaaaaaaaaa', 'paypal', null, 149900, 'business')$q$) = '22023', 'a plan other than the subscription''s was accepted');
  perform pg_temp.expect(pg_temp.state_of(format($q$select public.create_membership_order('73000000-0000-4000-8000-0000000000b2', %L, 'paypal', 'kv_bbbbbbbbbbbbbbbbbbbbbbbbbbbb', 'starter', 24900, 'USD', null, now() + interval '1 hour')$q$, (select id from ids where name = 'sub1'))) = '42501', 'another company ordered on this subscription');
  perform pg_temp.expect(pg_temp.state_of(format($q$select public.create_membership_order('73000000-0000-4000-8000-0000000000b1', %L, 'paypal', 'kv_cccccccccccccccccccccccccccc', 'starter', 24900, 'USD', null, now() - interval '1 minute')$q$, (select id from ids where name = 'sub1'))) = '22023', 'an expired order was stored');
end $$;

-- money that does not match the order is kept and grants nothing
do $$
declare r jsonb; n int;
begin
  perform pg_temp.new_order('kv_order_one_0000000000000000');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-low', 'pay-low', 100);
  perform pg_temp.expect(r->>'disposition' = 'mismatch' and r->>'reason' = 'amount_or_currency_does_not_match_order', 'a short amount was not a mismatch: ' || r::text);
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-cur', 'pay-cur', 24900, 'EUR');
  perform pg_temp.expect(r->>'disposition' = 'mismatch', 'a wrong currency was accepted');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-late', 'pay-late', 24900, 'USD', null, now() + interval '2 hours');
  perform pg_temp.expect(r->>'reason' = 'confirmed_after_order_expired', 'a payment after expiry was accepted: ' || r::text);
  select count(*) into n from public.billing_periods where tenant_id = '73000000-0000-4000-8000-0000000000b1';
  perform pg_temp.expect(n = 0, 'a mismatched payment granted a period');
  r := pg_temp.pay('kv_does_not_exist_000000000000', 'ev-x', 'pay-x');
  perform pg_temp.expect(r->>'disposition' = 'unknown_order', 'an unknown order was not refused');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-prov', 'pay-prov', 24900, 'USD', null, now(), null, 'tilopay');
  perform pg_temp.expect(r->>'disposition' = 'unknown_order', 'another provider paid this order');
end $$;

-- the matching payment grants once, with gross, fee and net
do $$
declare r jsonb; n int; s public.membership_settlements;
begin
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-ok', 'pay-ok', 24900, 'USD', 1100);
  perform pg_temp.expect(r->>'disposition' = 'applied' and (r->>'duplicate')::boolean = false and r->>'planCode' = 'starter' and r->>'periodStartsAt' is not null, 'the matching payment was not applied: ' || r::text);
  select * into s from public.membership_settlements where provider = 'paypal' and external_event_id = 'ev-ok';
  perform pg_temp.expect(s.gross_minor = 24900 and s.fee_minor = 1100 and s.net_minor = 23800 and s.currency = 'USD', 'gross, fee or net are wrong');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-ok', 'pay-ok', 24900, 'USD', 1100);
  perform pg_temp.expect((r->>'duplicate')::boolean and r->>'disposition' = 'applied', 'a redelivery was not a duplicate');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-ok-again', 'pay-ok', 24900, 'USD', 1100);
  perform pg_temp.expect((r->>'duplicate')::boolean, 'the same payment under another event id was recorded twice');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-ok', 'pay-ok', 24900, 'USD', 1100, now(), null, 'paypal', 'another-hash');
  perform pg_temp.expect(r->>'disposition' = 'conflict', 'a reused event id with other data was accepted');
  r := pg_temp.pay('kv_order_one_0000000000000000', 'ev-second', 'pay-second');
  perform pg_temp.expect(r->>'disposition' = 'duplicate_order_payment', 'a second payment of a paid order was applied: ' || r::text);
  perform pg_temp.new_order('kv_order_two_0000000000000000');
  r := pg_temp.pay('kv_order_two_0000000000000000', 'ev-reuse', 'pay-ok');
  perform pg_temp.expect(r->>'disposition' = 'conflict', 'a payment id was reused for another order');
  select count(*) into n from public.billing_periods where tenant_id = '73000000-0000-4000-8000-0000000000b1';
  perform pg_temp.expect(n = 1, 'one payment must grant exactly one period, found ' || n);
end $$;

-- on-chain orders: token, chain, wallet and amount must be the ordered ones
do $$
declare r jsonb;
  good jsonb := '{"token":"0x1111111111111111111111111111111111111111","chainId":"137","merchant":"0x2222222222222222222222222222222222222222","amount":"249.00"}';
begin
  perform pg_temp.expect(pg_temp.state_of($q$select pg_temp.new_order('kv_chain_noasset_0000000000000', 'makapay')$q$) = '23514', 'an on-chain order without its asset was stored');
  perform pg_temp.new_order('kv_chain_one_000000000000000', 'makapay', good);
  r := pg_temp.pay('kv_chain_one_000000000000000', 'ch-bad', 'chain-bad', null, null, null, now(), good || '{"merchant":"0x3333333333333333333333333333333333333333"}', 'makapay');
  perform pg_temp.expect(r->>'disposition' = 'mismatch' and r->>'grossMinor' is null, 'another wallet was accepted or valued: ' || r::text);
  r := pg_temp.pay('kv_chain_one_000000000000000', 'ch-short', 'chain-short', null, null, null, now(), good || '{"amount":"248.99999999"}', 'makapay');
  perform pg_temp.expect(r->>'disposition' = 'mismatch', 'a short on-chain amount was accepted');
  r := pg_temp.pay('kv_chain_one_000000000000000', 'ch-ok', 'chain-ok', null, null, null, now(), good || '{"amount":"249","merchant":"0x2222222222222222222222222222222222222222"}', 'makapay');
  perform pg_temp.expect(r->>'disposition' in ('applied', 'held') and (r->>'grossMinor')::bigint = 24900, 'the exact on-chain payment was not taken: ' || r::text);
end $$;

-- adjustments are recorded, bounded by the payment, and change no access
do $$
declare r jsonb; before int; after int;
begin
  select count(*) into before from public.billing_periods where tenant_id = '73000000-0000-4000-8000-0000000000b1';
  r := pg_temp.adjust('adj-none', 'pay-unknown', 'refund', 100);
  perform pg_temp.expect(r->>'disposition' = 'unknown_payment', 'an adjustment of an unknown payment was recorded');
  r := pg_temp.adjust('adj-1', 'pay-ok', 'refund', 10000);
  perform pg_temp.expect(r->>'disposition' = 'recorded' and (r->>'fullyReversed')::boolean = false, 'a partial refund: ' || r::text);
  r := pg_temp.adjust('adj-1', 'pay-ok', 'refund', 10000);
  perform pg_temp.expect((r->>'duplicate')::boolean, 'a redelivered refund was recorded twice');
  r := pg_temp.adjust('adj-big', 'pay-ok', 'chargeback', 20000);
  perform pg_temp.expect(r->>'disposition' = 'mismatch' and r->>'reason' = 'adjustments_exceed_payment', 'more than was paid came back: ' || r::text);
  r := pg_temp.adjust('adj-cur', 'pay-ok', 'refund', 100, 'EUR');
  perform pg_temp.expect(r->>'disposition' = 'mismatch', 'a refund in another currency');
  r := pg_temp.adjust('adj-2', 'pay-ok', 'chargeback', 14900);
  perform pg_temp.expect(r->>'disposition' = 'recorded' and (r->>'fullyReversed')::boolean, 'the rest did not fully reverse the payment: ' || r::text);
  select count(*) into after from public.billing_periods where tenant_id = '73000000-0000-4000-8000-0000000000b1';
  perform pg_temp.expect(before = after, 'an adjustment changed the periods');
end $$;

-- reconciliation and isolation: owners and administrators of the company only
do $$
declare v record; n int;
begin
  perform pg_temp.as_user('73000000-0000-4000-8000-000000000001');
  select * into v from public.membership_reconciliation where payment_id = 'pay-ok';
  perform pg_temp.expect(v.gross_minor = 24900 and v.fee_minor = 1100 and v.net_minor = 23800 and v.refunded_minor = 10000 and v.charged_back_minor = 14900 and v.plan_code = 'starter' and v.source_event_id = 'ev-ok', 'the reconciliation line is wrong: ' || row_to_json(v)::text);
  reset role;
  perform pg_temp.as_user('73000000-0000-4000-8000-000000000004');
  select (select count(*) from public.membership_reconciliation) + (select count(*) from public.membership_orders) + (select count(*) from public.membership_settlements) into n;
  perform pg_temp.expect(n = 0, 'another company reads these payments');
  reset role;
  perform pg_temp.as_user('73000000-0000-4000-8000-000000000002');
  select count(*) into n from public.membership_settlements;
  perform pg_temp.expect(n = 0, 'a plain member reads the settlements');
  perform pg_temp.expect(pg_temp.state_of($q$update public.membership_orders set status = 'paid'$q$) = '42501', 'a member updated an order');
  reset role;
end $$;

select 'membership_payments: OK' as result;
