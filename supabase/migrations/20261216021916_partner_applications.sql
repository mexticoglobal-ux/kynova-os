-- Private, program-scoped partner applications. Applications never create an active partner.
begin;

create table public.partner_applications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null check (char_length(full_name) between 2 and 120),
  country_code text not null check (country_code ~ '^[A-Z]{2}$'),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  adult_confirmed_at timestamptz not null,
  privacy_accepted_at timestamptz not null,
  referral_experience text not null default '' check (char_length(referral_experience) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  unique (tenant_id, user_id)
);

create index partner_applications_tenant_status_created_idx
  on public.partner_applications (tenant_id, status, created_at desc);

alter table public.partner_applications enable row level security;
revoke all on table public.partner_applications from public, anon, authenticated, service_role;
create policy partner_applications_no_direct_access on public.partner_applications
  for all to authenticated using (false) with check (false);

create or replace function public.resolve_partner_application_program()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count bigint;
  v_tenant uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select count(*), (array_agg(s.tenant_id))[1] into v_count, v_tenant
    from public.partner_program_states s
    join public.tenants t on t.id = s.tenant_id and t.status = 'active'
   where exists (
     select 1 from jsonb_array_elements(coalesce(s.state->'programs', '[]'::jsonb)) p(value)
      where p.value->>'tenantId' = s.tenant_id::text
   );
  if v_count <> 1 then return null; end if;
  return v_tenant;
end;
$$;

create or replace function public.submit_partner_application(
  p_tenant uuid,
  p_full_name text,
  p_country_code text,
  p_phone text,
  p_adult_confirmed boolean,
  p_privacy_accepted boolean,
  p_referral_experience text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_email text;
  v_application public.partner_applications%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  select lower(btrim(u.email)) into v_email from auth.users u
   where u.id = v_user and u.email_confirmed_at is not null;
  if v_email is null or v_email = '' then
    raise exception 'verified email required' using errcode = '42501';
  end if;
  if p_tenant is null
     or p_full_name is null or char_length(btrim(p_full_name)) not between 2 and 120
     or p_country_code is null or p_country_code !~ '^[A-Z]{2}$'
     or p_phone is null or p_phone !~ '^\+[1-9][0-9]{7,14}$'
     or p_adult_confirmed is distinct from true
     or p_privacy_accepted is distinct from true
     or coalesce(char_length(p_referral_experience), 0) > 1000 then
    raise exception 'invalid application' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.partner_program_states s
    join public.tenants t on t.id = s.tenant_id and t.status = 'active'
    where s.tenant_id = p_tenant
      and exists (
        select 1 from jsonb_array_elements(coalesce(s.state->'programs', '[]'::jsonb)) p(value)
        where p.value->>'tenantId' = p_tenant::text
      )
  ) then
    raise exception 'partner program unavailable' using errcode = 'P0002';
  end if;

  insert into public.partner_applications
    (tenant_id, user_id, email, full_name, country_code, phone, adult_confirmed_at, privacy_accepted_at, referral_experience)
  values
    (p_tenant, v_user, v_email, btrim(p_full_name), p_country_code, p_phone,
     now(), now(), btrim(coalesce(p_referral_experience, '')))
  on conflict (tenant_id, user_id) do update set
    email = excluded.email,
    full_name = excluded.full_name,
    country_code = excluded.country_code,
    phone = excluded.phone,
    adult_confirmed_at = excluded.adult_confirmed_at,
    privacy_accepted_at = excluded.privacy_accepted_at,
    referral_experience = excluded.referral_experience,
    updated_at = now()
  where public.partner_applications.status = 'pending'
  returning * into v_application;
  if not found then
    raise exception 'application already reviewed' using errcode = '23505';
  end if;
  return jsonb_build_object('status', v_application.status, 'createdAt', v_application.created_at);
end;
$$;

create or replace function public.partner_application_for_user(p_tenant uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_application public.partner_applications%rowtype;
begin
  if v_user is null then raise exception 'not authenticated' using errcode = '28000'; end if;
  if not exists (select 1 from auth.users u where u.id = v_user and u.email_confirmed_at is not null) then
    raise exception 'verified email required' using errcode = '42501';
  end if;
  select * into v_application from public.partner_applications
   where tenant_id = p_tenant and user_id = v_user;
  if not found then return null; end if;
  return jsonb_build_object('status', v_application.status, 'createdAt', v_application.created_at);
end;
$$;

create or replace function public.list_partner_applications(p_tenant uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not private.can_write(p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'email', a.email, 'name', a.full_name, 'countryCode', a.country_code,
      'phone', a.phone, 'adultConfirmedAt', a.adult_confirmed_at,
      'privacyAcceptedAt', a.privacy_accepted_at,
      'referralExperience', a.referral_experience, 'status', a.status, 'createdAt', a.created_at
    ) order by a.created_at desc)
    from public.partner_applications a where a.tenant_id = p_tenant
  ), '[]'::jsonb);
end;
$$;

create or replace function public.decide_partner_application(p_tenant uuid, p_application uuid, p_decision text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application public.partner_applications%rowtype;
  v_user uuid := (select auth.uid());
begin
  if v_user is null or not private.can_write(p_tenant) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_decision not in ('accepted', 'rejected') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  update public.partner_applications set status = p_decision, decided_by = v_user,
    decided_at = now(), updated_at = now()
   where tenant_id = p_tenant and id = p_application and status = 'pending'
   returning * into v_application;
  if not found then raise exception 'application unavailable' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', v_application.id, 'status', v_application.status);
end;
$$;

revoke all on function public.submit_partner_application(uuid, text, text, text, boolean, boolean, text)
  from public, anon, authenticated, service_role;
revoke all on function public.resolve_partner_application_program() from public, anon, authenticated, service_role;
revoke all on function public.partner_application_for_user(uuid) from public, anon, authenticated, service_role;
revoke all on function public.list_partner_applications(uuid) from public, anon, authenticated, service_role;
revoke all on function public.decide_partner_application(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.submit_partner_application(uuid, text, text, text, boolean, boolean, text) to authenticated;
grant execute on function public.resolve_partner_application_program() to authenticated;
grant execute on function public.partner_application_for_user(uuid) to authenticated;
grant execute on function public.list_partner_applications(uuid) to authenticated;
grant execute on function public.decide_partner_application(uuid, uuid, text) to authenticated;

commit;
