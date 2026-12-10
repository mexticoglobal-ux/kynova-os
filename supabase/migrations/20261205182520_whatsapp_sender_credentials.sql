-- Server-only encrypted WhatsApp Cloud API credentials, scoped to one tenant and one connected business number.
-- The bearer token is encrypted by the application with KYNOVA_ENCRYPTION_KEY before it reaches Postgres.
-- Never store or return plaintext credentials from SQL. This does not activate an account or send messages.

create table public.whatsapp_sender_credentials (
  tenant_id uuid not null,
  integration_account_id uuid not null,
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{5,32}$'),
  api_version text not null check (api_version ~ '^v[0-9]+\.[0-9]+$'),
  credential_ct text,
  status text not null check (status in ('active', 'revoked')),
  verified_at timestamptz not null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, integration_account_id),
  foreign key (tenant_id, integration_account_id)
    references public.integration_accounts (tenant_id, id) on delete cascade,
  check (
    (status = 'active' and credential_ct is not null and credential_ct ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' and char_length(credential_ct) <= 12000)
    or (status = 'revoked' and credential_ct is null)
  )
);

create trigger whatsapp_sender_credentials_touch
  before update on public.whatsapp_sender_credentials
  for each row execute function private.touch_updated_at();
create trigger whatsapp_sender_credentials_audit
  after insert or update or delete on public.whatsapp_sender_credentials
  for each row execute function private.audit_row('credential_ct');

alter table public.whatsapp_sender_credentials enable row level security;
revoke all on table public.whatsapp_sender_credentials from public, anon, authenticated, service_role;
create policy whatsapp_sender_credentials_no_direct_access
  on public.whatsapp_sender_credentials for select to authenticated using (false);

-- Called only by trusted server code AFTER validating the token with Meta and encrypting it with tenant-bound AAD.
create function public.save_whatsapp_sender_credential(
  p_tenant uuid,
  p_integration_account uuid,
  p_user uuid,
  p_phone_number_id text,
  p_api_version text,
  p_credential_ct text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare account public.integration_accounts;
begin
  if p_phone_number_id is null or p_phone_number_id !~ '^[0-9]{5,32}$'
     or p_api_version is null or p_api_version !~ '^v[0-9]+\.[0-9]+$'
     or p_credential_ct is null or p_credential_ct !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
     or char_length(p_credential_ct) > 12000 then
    raise exception 'invalid whatsapp credential' using errcode = '22023';
  end if;
  if p_user is null or not private.member_is_admin(p_user, p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into account
    from public.integration_accounts
   where tenant_id = p_tenant and id = p_integration_account
     and category = 'conversation' and provider = 'whatsapp'
     and status = 'active' and external_account_id = p_phone_number_id
   for update;
  if account.id is null then raise exception 'whatsapp account mismatch' using errcode = '23514'; end if;

  insert into public.whatsapp_sender_credentials (
    tenant_id, integration_account_id, phone_number_id, api_version,
    credential_ct, status, verified_at, updated_by
  ) values (
    p_tenant, p_integration_account, p_phone_number_id, p_api_version,
    p_credential_ct, 'active', now(), p_user
  )
  on conflict (tenant_id, integration_account_id) do update
    set phone_number_id = excluded.phone_number_id,
        api_version = excluded.api_version,
        credential_ct = excluded.credential_ct,
        status = 'active',
        verified_at = excluded.verified_at,
        updated_by = excluded.updated_by;
  return true;
end;
$$;

-- Server-only lookup. The caller must decrypt with AAD `${tenantId}:whatsapp:${integrationAccountId}`.
create function public.get_whatsapp_sender_credential(p_tenant uuid, p_integration_account uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'phoneNumberId', c.phone_number_id,
    'apiVersion', c.api_version,
    'credentialCt', c.credential_ct
  )
  from public.whatsapp_sender_credentials c
  join public.integration_accounts a
    on a.tenant_id = c.tenant_id and a.id = c.integration_account_id
   and a.category = 'conversation' and a.provider = 'whatsapp'
   and a.status = 'active' and a.external_account_id = c.phone_number_id
  join public.tenants t on t.id = c.tenant_id and t.status = 'active'
  where c.tenant_id = p_tenant and c.integration_account_id = p_integration_account and c.status = 'active';
$$;

create function public.revoke_whatsapp_sender_credential(p_tenant uuid, p_integration_account uuid, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null or not private.member_is_admin(p_user, p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  update public.whatsapp_sender_credentials
     set credential_ct = null, status = 'revoked', updated_by = p_user
   where tenant_id = p_tenant and integration_account_id = p_integration_account and status = 'active';
  return found;
end;
$$;

revoke execute on function
  public.save_whatsapp_sender_credential(uuid, uuid, uuid, text, text, text),
  public.get_whatsapp_sender_credential(uuid, uuid),
  public.revoke_whatsapp_sender_credential(uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function
  public.save_whatsapp_sender_credential(uuid, uuid, uuid, text, text, text),
  public.get_whatsapp_sender_credential(uuid, uuid),
  public.revoke_whatsapp_sender_credential(uuid, uuid, uuid)
  to service_role;
