-- Creator execution tasks (ADR-0039): the durable record of "this company approved this channel package and asked to execute it". One table and one function.
--   * One row per company and approved CONTENT: the database hashes the content itself (SHA-256 of the jsonb text, whose keys it orders), so asking twice for the same
--     content returns the same task and a client cannot choose the key.
--   * A signed-in member who may write asks through the function; the company is checked inside it. Members of the company read their tasks (RLS); nobody inserts, updates or deletes directly.
--   * A task is queued on approval. Each video script is generated only after an explicit user action through the controlled AI path, then saved by a server-only function.
--     This is an on-demand pilot path; it is not a background worker, and does not research, create media or publish.
--   * Not public.tasks: that table holds the follow-up tasks people edit by hand; it has no content, no idempotency key and no execution states.
--
-- Validation status: applied and tested with rollback in kynova-spike-desechable; not applied to production.
-- Reversal plan (development only, destroys the tasks): drop function public.request_creator_execution; drop table public.creator_execution_tasks.

create table public.creator_execution_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) < 262144),
  status text not null default 'queued' check (status in ('blocked', 'queued', 'running', 'completed', 'failed', 'cancelled')),
  status_reason text check (status_reason is null or status_reason ~ '^[a-z][a-z0-9_]{0,63}$'),
  result jsonb check (result is null or pg_column_size(result) < 262144),
  requested_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, content_hash),
  check (status <> 'blocked' or status_reason is not null),
  check (status <> 'completed' or result is not null)
);
create index creator_execution_tasks_tenant_idx on public.creator_execution_tasks (tenant_id, created_at desc);

create trigger creator_execution_tasks_protect_tenant before update on public.creator_execution_tasks for each row execute function private.protect_identity();
create trigger creator_execution_tasks_touch before update on public.creator_execution_tasks for each row execute function private.touch_updated_at();
-- the audit trail records who changed what, never the content or the result
create trigger creator_execution_tasks_audit after insert or update or delete on public.creator_execution_tasks for each row execute function private.audit_row('payload', 'result');

-- Deny by default, then: members of the company may read. No role writes the table directly.
alter table public.creator_execution_tasks enable row level security;
revoke all on table public.creator_execution_tasks from public, anon, authenticated, service_role;
grant select on table public.creator_execution_tasks to authenticated;
create policy creator_execution_tasks_select on public.creator_execution_tasks
  for select to authenticated using ((select private.is_member(tenant_id)));

-- Asks for the execution of an approved package: {created, task}. The caller must be a member who may write in the company. Idempotent per (company, content):
-- the same content returns the existing task untouched. A company cannot keep more than 50 tasks that are waiting (53400).
create function public.request_creator_execution(p_tenant uuid, p_payload jsonb)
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

  select * into v_row from public.creator_execution_tasks where tenant_id = p_tenant and content_hash = v_hash;
  if not found then
    if (select count(*) from public.creator_execution_tasks where tenant_id = p_tenant and status in ('blocked', 'queued', 'running')) >= 50 then
      raise exception 'too many waiting tasks' using errcode = '53400';
    end if;
    insert into public.creator_execution_tasks (tenant_id, content_hash, payload, status, status_reason, requested_by)
    values (p_tenant, v_hash, p_payload, 'queued', null, v_user)
    on conflict (tenant_id, content_hash) do nothing
    returning * into v_row;
    v_created := found;
    -- another request with the same content won the race: return its task
    if not v_created then select * into v_row from public.creator_execution_tasks where tenant_id = p_tenant and content_hash = v_hash; end if;
  end if;

  return jsonb_build_object(
    'created', v_created,
    'task', jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason, 'contentHash', v_row.content_hash, 'result', v_row.result,
                               'approvedAt', v_row.approved_at, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at)
  );
end;
$$;
revoke execute on function public.request_creator_execution(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.request_creator_execution(uuid, jsonb) to authenticated;

-- Only the server may save validated model output. The app's signed-in user can read it through RLS but cannot forge or overwrite it.
create function public.save_creator_script(p_tenant uuid, p_task uuid, p_video text, p_script jsonb)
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
         status = case when v_missing = 0 then 'completed' else 'queued' end,
         status_reason = null
   where id = p_task and tenant_id = p_tenant
   returning * into v_row;
  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'statusReason', v_row.status_reason, 'contentHash', v_row.content_hash, 'result', v_row.result,
                            'approvedAt', v_row.approved_at, 'createdAt', v_row.created_at, 'updatedAt', v_row.updated_at);
end;
$$;
revoke execute on function public.save_creator_script(uuid, uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_creator_script(uuid, uuid, text, jsonb) to service_role;
