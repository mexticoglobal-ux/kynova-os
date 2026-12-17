-- Re-approving the same package safely wakes a task previously stopped by a configuration gate.
-- Existing generated scripts are preserved; their idempotent request IDs prevent duplicate provider calls.

create or replace function public.request_creator_execution(p_tenant uuid, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_hash text;
  v_row public.creator_execution_tasks;
  v_created boolean := false;
begin
  if v_user is null or not private.can_write(p_tenant) then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or pg_column_size(p_payload) >= 262144 then raise exception 'invalid package' using errcode = '22023'; end if;
  v_hash := encode(sha256(convert_to(p_payload::text, 'UTF8')), 'hex');

  select * into v_row from public.creator_execution_tasks where tenant_id = p_tenant and content_hash = v_hash for update;
  if not found then
    if (select count(*) from public.creator_execution_tasks where tenant_id = p_tenant and status in ('blocked', 'queued', 'running')) >= 50 then
      raise exception 'too many waiting tasks' using errcode = '53400';
    end if;
    insert into public.creator_execution_tasks (tenant_id, content_hash, payload, status, status_reason, requested_by)
    values (p_tenant, v_hash, p_payload, 'queued', null, v_user)
    on conflict (tenant_id, content_hash) do nothing
    returning * into v_row;
    v_created := found;
    if not v_created then
      select * into v_row from public.creator_execution_tasks where tenant_id = p_tenant and content_hash = v_hash for update;
    end if;
  elsif v_row.status = 'blocked' then
    if (select count(*) from public.creator_execution_tasks where tenant_id = p_tenant and status in ('blocked', 'queued', 'running') and id <> v_row.id) >= 50 then
      raise exception 'too many waiting tasks' using errcode = '53400';
    end if;
    update public.creator_execution_tasks
       set status = 'queued', status_reason = null, requested_by = v_user,
           approved_at = now(), execution_lease_until = null
     where id = v_row.id and tenant_id = p_tenant
     returning * into v_row;
  end if;

  return jsonb_build_object(
    'created', v_created,
    'task', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason, 'contentHash', v_row.content_hash, 'result', v_row.result,
                               'approvedAt', v_row.approved_at, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at)
  );
end;
$$;
