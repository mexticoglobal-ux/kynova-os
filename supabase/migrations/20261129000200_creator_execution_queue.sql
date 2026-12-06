-- Background execution lease for Creator Studio. Queue messages contain identifiers only;
-- the approved payload stays in the tenant-scoped database row.
-- Reversal (development only): drop the new functions, restore the previous save function, then drop execution_lease_until.

alter table public.creator_execution_tasks
  add column execution_lease_until timestamptz;

create function public.claim_creator_execution(p_tenant uuid, p_task uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.creator_execution_tasks;
begin
  select * into v_row
    from public.creator_execution_tasks
   where id = p_task and tenant_id = p_tenant
   for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if v_row.status = 'completed' then return jsonb_build_object('state', 'completed'); end if;
  if v_row.status not in ('queued', 'running') then return jsonb_build_object('state', 'not_runnable'); end if;
  if v_row.requested_by is null then
    update public.creator_execution_tasks
       set status = 'blocked', status_reason = 'requester_missing', execution_lease_until = null
     where id = p_task and tenant_id = p_tenant;
    return jsonb_build_object('state', 'not_runnable');
  end if;
  if v_row.execution_lease_until is not null and v_row.execution_lease_until > now()
    then return jsonb_build_object('state', 'busy'); end if;

  update public.creator_execution_tasks
     set status = 'running', status_reason = null, execution_lease_until = now() + interval '10 minutes'
   where id = p_task and tenant_id = p_tenant
   returning * into v_row;
  return jsonb_build_object('state', 'claimed', 'requestedBy', v_row.requested_by, 'payload', v_row.payload,
    'task', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason,
      'contentHash', v_row.content_hash, 'result', v_row.result, 'approvedAt', v_row.approved_at,
      'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at));
end;
$$;
revoke execute on function public.claim_creator_execution(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_creator_execution(uuid, uuid) to service_role;

create function public.finish_creator_execution(p_tenant uuid, p_task uuid, p_status text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('blocked', 'failed') or p_reason is null or p_reason !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'invalid execution result' using errcode = '22023';
  end if;
  update public.creator_execution_tasks
     set status = p_status, status_reason = p_reason, execution_lease_until = null
   where id = p_task and tenant_id = p_tenant and status = 'running';
  if not found then raise exception 'creator task not running' using errcode = '55000'; end if;
end;
$$;
revoke execute on function public.finish_creator_execution(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.finish_creator_execution(uuid, uuid, text, text) to service_role;

create or replace function public.save_creator_script(p_tenant uuid, p_task uuid, p_video text, p_script jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.creator_execution_tasks;
  v_scripts jsonb;
  v_missing integer;
begin
  if p_script is null or jsonb_typeof(p_script) <> 'object'
     or (select count(*) from jsonb_object_keys(p_script)) <> 3
     or not (p_script ? 'hook' and p_script ? 'development' and p_script ? 'closing')
     or jsonb_typeof(p_script->'hook') <> 'string' or length(p_script->>'hook') > 600
     or jsonb_typeof(p_script->'development') <> 'string' or length(p_script->>'development') > 3000
     or jsonb_typeof(p_script->'closing') <> 'string' or length(p_script->>'closing') > 600 then
    raise exception 'invalid creator script' using errcode = '22023';
  end if;
  select * into v_row from public.creator_execution_tasks where id = p_task and tenant_id = p_tenant for update;
  if not found then raise exception 'creator task not found' using errcode = 'P0002'; end if;
  if not exists (select 1 from jsonb_array_elements(v_row.payload->'videos') video where video->>'id' = p_video) then
    raise exception 'video is not part of approved package' using errcode = '22023';
  end if;
  v_scripts := coalesce(v_row.result->'scripts', '{}'::jsonb);
  if v_scripts ? p_video then
    return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason, 'contentHash', v_row.content_hash, 'result', v_row.result,
                              'approvedAt', v_row.approved_at, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at);
  end if;
  if v_row.status not in ('queued', 'running') then raise exception 'creator task is not runnable' using errcode = '55000'; end if;
  v_scripts := v_scripts || jsonb_build_object(p_video, p_script);
  select count(*) into v_missing
    from jsonb_array_elements(v_row.payload->'videos') video
   where not (v_scripts ? (video->>'id'));
  update public.creator_execution_tasks
     set result = jsonb_build_object('scripts', v_scripts),
         status = case when v_missing = 0 then 'completed' else 'running' end,
         status_reason = null,
         execution_lease_until = case when v_missing = 0 then null else execution_lease_until end
   where id = p_task and tenant_id = p_tenant
   returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason, 'contentHash', v_row.content_hash, 'result', v_row.result,
                            'approvedAt', v_row.approved_at, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at);
end;
$$;
revoke execute on function public.save_creator_script(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_creator_script(uuid, uuid, text, jsonb) to service_role;
