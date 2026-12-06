-- ADR-0044: bind a PayPal Orders v2 id to the already stored membership order before redirecting the buyer.
alter table public.membership_orders add column provider_order_id text;
alter table public.membership_orders add constraint membership_orders_provider_order_id_check
  check (provider_order_id is null or (provider = 'paypal' and provider_order_id ~ '^[A-Za-z0-9-]{5,64}$'));
create unique index membership_orders_provider_order_id_uidx on public.membership_orders (provider, provider_order_id) where provider_order_id is not null;

create function public.link_paypal_membership_order(p_order_ref text, p_provider_order_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_rows integer;
begin
  if p_order_ref is null or p_order_ref !~ '^kv_[A-Za-z0-9_-]{24,64}$' or p_provider_order_id is null or p_provider_order_id !~ '^[A-Za-z0-9-]{5,64}$' then
    raise exception 'invalid order reference' using errcode = '22023';
  end if;
  update public.membership_orders set provider_order_id = p_provider_order_id, updated_at = now()
   where order_ref = p_order_ref and provider = 'paypal' and provider_order_id is null and status = 'open' and expires_at > now();
  get diagnostics v_rows = row_count;
  if v_rows = 1 then return true; end if;
  if exists (select 1 from public.membership_orders where provider = 'paypal' and provider_order_id = p_provider_order_id and order_ref = p_order_ref) then return true; end if;
  return false;
end; $$;

create function public.membership_order_for_paypal_capture(p_provider_order_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare o public.membership_orders;
begin
  if p_provider_order_id is null or p_provider_order_id !~ '^[A-Za-z0-9-]{5,64}$' then raise exception 'invalid provider order id' using errcode = '22023'; end if;
  select * into o from public.membership_orders where provider = 'paypal' and provider_order_id = p_provider_order_id;
  if not found then return null; end if;
  return jsonb_build_object('tenantId', o.tenant_id, 'subscriptionId', o.subscription_id, 'orderRef', o.order_ref, 'planCode', o.plan_code,
    'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'expiresAt', o.expires_at);
end; $$;

revoke all on function public.link_paypal_membership_order(text, text), public.membership_order_for_paypal_capture(text) from public, anon, authenticated, service_role;
grant execute on function public.link_paypal_membership_order(text, text), public.membership_order_for_paypal_capture(text) to service_role;
