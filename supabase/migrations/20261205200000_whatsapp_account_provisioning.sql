-- Provision one WhatsApp Cloud API number for a company without putting provider secrets in SQL logs.
-- The app generates the plaintext keys, hashes the inbound/verification keys and encrypts the bearer token before this RPC.
alter table public.integration_accounts
  add column webhook_verify_token_hash text
    check (webhook_verify_token_hash is null or webhook_verify_token_hash ~ '^[0-9a-f]{64}$');

create unique index integration_accounts_whatsapp_verify_hash
  on public.integration_accounts (webhook_verify_token_hash)
  where webhook_verify_token_hash is not null;

create function public.provision_whatsapp_sender_account(
  p_tenant uuid,
  p_user uuid,
  p_account_id uuid,
  p_display_name text,
  p_phone_number_id text,
  p_api_version text,
  p_credential_ct text,
  p_inbound_key_hash text,
  p_webhook_verify_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_account_id is null
     or p_display_name is null or char_length(btrim(p_display_name)) not between 1 and 120
     or p_phone_number_id is null or p_phone_number_id !~ '^[0-9]{5,32}$'
     or p_api_version is null or p_api_version !~ '^v[0-9]+\.[0-9]+$'
     or p_credential_ct is null or p_credential_ct !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' or char_length(p_credential_ct) > 12000
     or p_inbound_key_hash is null or p_inbound_key_hash !~ '^[0-9a-f]{64}$'
     or p_webhook_verify_token_hash is null or p_webhook_verify_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid whatsapp provisioning' using errcode = '22023';
  end if;
  if p_user is null or not private.member_is_admin(p_user, p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.integration_accounts (
    id, tenant_id, category, provider, display_name, external_account_id, status,
    inbound_key_hash, webhook_verify_token_hash, created_by
  ) values (
    p_account_id, p_tenant, 'conversation', 'whatsapp', btrim(p_display_name), p_phone_number_id, 'active',
    p_inbound_key_hash, p_webhook_verify_token_hash, p_user
  );
  insert into public.whatsapp_sender_credentials (
    tenant_id, integration_account_id, phone_number_id, api_version,
    credential_ct, status, verified_at, updated_by
  ) values (
    p_tenant, p_account_id, p_phone_number_id, p_api_version,
    p_credential_ct, 'active', now(), p_user
  );
  return p_account_id;
end;
$$;

create function public.verify_whatsapp_webhook_token(p_inbound_key_hash text, p_verify_token_hash text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.integration_accounts a
    where a.provider = 'whatsapp' and a.category = 'conversation' and a.status = 'active'
      and a.inbound_key_hash = p_inbound_key_hash and a.webhook_verify_token_hash = p_verify_token_hash
  );
$$;

revoke execute on function public.provision_whatsapp_sender_account(uuid, uuid, uuid, text, text, text, text, text, text)
  from public, anon, authenticated;
revoke execute on function public.verify_whatsapp_webhook_token(text, text) from public, anon, authenticated;
grant execute on function public.provision_whatsapp_sender_account(uuid, uuid, uuid, text, text, text, text, text, text) to service_role;
grant execute on function public.verify_whatsapp_webhook_token(text, text) to service_role;
