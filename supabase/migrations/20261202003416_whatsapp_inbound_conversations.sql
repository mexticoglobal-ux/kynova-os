-- Signed WhatsApp text messages enter the same tenant-scoped CRM inbox NEX reads.
-- The integration account is resolved from the inbound URL key hash; sender data never selects a tenant.
create or replace function public.ingest_inbound_event(
  p_key_hash text,
  p_provider text,
  p_external_event_id text,
  p_signature_valid boolean,
  p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.integration_accounts;
  v_inbound_id uuid;
  v_received_at timestamptz;
  v_contact_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_sender text;
  v_name text;
  v_body text;
begin
  select * into a
  from public.integration_accounts
  where inbound_key_hash = p_key_hash and provider = p_provider and status = 'active';
  if a.id is null then return jsonb_build_object('status', 'rejected'); end if;
  if not exists (select 1 from public.tenants where id = a.tenant_id and status = 'active') then
    return jsonb_build_object('status', 'rejected');
  end if;

  -- The route verifies Meta's HMAC before this service-only function is called. Validate the normalized contract again
  -- here because this function is the final trust boundary before customer data is written to the CRM.
  if p_provider = 'whatsapp' and (
    p_signature_valid is distinct from true
    or jsonb_typeof(p_payload) is distinct from 'object'
    or p_payload ->> 'provider' is distinct from 'whatsapp'
    or p_payload ->> 'externalEventId' is distinct from p_external_event_id
    or jsonb_typeof(p_payload -> 'sender') is distinct from 'object'
    or p_payload -> 'sender' ->> 'kind' is distinct from 'whatsapp'
    or p_payload -> 'sender' ->> 'providerScopedId' is null
    or p_payload -> 'sender' ->> 'providerScopedId' !~ '^[0-9]{5,20}$'
    or p_payload ->> 'externalThreadId' is distinct from p_payload -> 'sender' ->> 'providerScopedId'
    or jsonb_typeof(p_payload -> 'content') is distinct from 'object'
    or p_payload -> 'content' ->> 'type' is distinct from 'text'
    or p_payload -> 'content' ->> 'text' is null
    or char_length(btrim(p_payload -> 'content' ->> 'text')) not between 1 and 4096
    or (a.external_account_id is not null and p_payload ->> 'businessPhoneNumberId' is distinct from a.external_account_id)
  ) then
    return jsonb_build_object('status', 'rejected');
  end if;

  insert into public.inbound_dedup (integration_account_id, external_event_id)
  values (a.id, p_external_event_id)
  on conflict do nothing;
  if not found then return jsonb_build_object('status', 'duplicate'); end if;

  insert into public.inbound_events (tenant_id, integration_account_id, provider, external_event_id, signature_valid, payload)
  values (a.tenant_id, a.id, p_provider, p_external_event_id, p_signature_valid, p_payload)
  returning id, received_at into v_inbound_id, v_received_at;
  update public.integration_accounts set last_event_at = now() where id = a.id;

  if p_provider = 'whatsapp' then
    v_sender := p_payload -> 'sender' ->> 'providerScopedId';
    v_name := nullif(left(btrim(p_payload -> 'sender' ->> 'displayName'), 120), '');
    v_body := btrim(p_payload -> 'content' ->> 'text');

    -- Serialize first-contact creation for this company and WhatsApp identity. The following unique index remains
    -- the final guard against duplicate identities if two deliveries race through the same account.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(a.tenant_id::text || ':whatsapp:' || v_sender, 0));
    select ci.contact_id into v_contact_id
    from public.contact_identities ci
    where ci.tenant_id = a.tenant_id and ci.kind = 'whatsapp' and ci.provider = 'whatsapp' and ci.value_normalized = v_sender;

    if v_contact_id is null then
      insert into public.contacts (tenant_id, display_name, source_provider, source_integration_account_id, attributes)
      values (a.tenant_id, coalesce(v_name, 'WhatsApp ' || right(v_sender, 4)), 'whatsapp', a.id, '{}'::jsonb)
      returning id into v_contact_id;
      insert into public.contact_identities (tenant_id, contact_id, kind, provider, value_normalized, is_primary)
      values (a.tenant_id, v_contact_id, 'whatsapp', 'whatsapp', v_sender, true);
    else
      update public.contacts
      set display_name = case when display_name = 'Visitante' and v_name is not null then v_name else display_name end,
          last_activity_at = now(), updated_at = now()
      where tenant_id = a.tenant_id and id = v_contact_id;
    end if;

    insert into public.conversations (
      tenant_id, kind, integration_account_id, contact_id, title, mode, external_thread_id,
      status, last_message_at, last_inbound_at, window_expires_at
    ) values (
      a.tenant_id, 'contact', a.id, v_contact_id, null, 'guided', v_sender,
      'open', now(), now(), now() + interval '24 hours'
    )
    on conflict (tenant_id, integration_account_id, external_thread_id) where external_thread_id is not null
    do update set
      status = case when public.conversations.status in ('closed', 'waiting') then 'open' else public.conversations.status end,
      last_message_at = excluded.last_message_at,
      last_inbound_at = excluded.last_inbound_at,
      window_expires_at = excluded.window_expires_at,
      closed_at = case when public.conversations.status = 'closed' then null else public.conversations.closed_at end,
      updated_at = now()
    returning id into v_conversation_id;

    insert into public.messages (tenant_id, conversation_id, direction, sender_kind, content_type, body, payload, provider_message_id)
    values (
      a.tenant_id, v_conversation_id, 'in', 'contact', 'text', v_body,
      jsonb_build_object('provider', 'whatsapp', 'sentAt', p_payload -> 'sentAt'), p_external_event_id
    )
    returning id into v_message_id;

    update public.inbound_events
    set status = 'processed', processed_at = now()
    where id = v_inbound_id and received_at = v_received_at;
  end if;

  return jsonb_build_object(
    'status', 'accepted',
    'contactId', v_contact_id,
    'conversationId', v_conversation_id,
    'messageId', v_message_id
  );
end;
$$;

revoke execute on function public.ingest_inbound_event(text, text, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.ingest_inbound_event(text, text, text, boolean, jsonb) to service_role;
