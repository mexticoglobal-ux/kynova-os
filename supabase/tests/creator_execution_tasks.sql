-- Creator Studio execution tasks (ADR-0039): approval is tenant isolated; script output is saved only via the server RPC.
-- Run with psql after 00_bootstrap.sql and every migration. This file uses fictitious rows only and is CI-only.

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

-- The test switches roles to exercise RLS and RPC grants. Its temporary assertion
-- helpers must remain callable under those roles; the helpers only inspect values.
grant execute on function pg_temp.state_of(text) to public;
grant execute on function pg_temp.expect(boolean, text) to public;

insert into auth.users (id, email) values
  ('67000000-0000-4000-8000-000000000001', 'creator-owner@example.test'),
  ('67000000-0000-4000-8000-000000000002', 'creator-other@example.test');
insert into public.tenants (id, name) values
  ('67000000-0000-4000-8000-0000000000a1', 'Creator Fixture A'),
  ('67000000-0000-4000-8000-0000000000a2', 'Creator Fixture B');
insert into public.memberships (user_id, tenant_id, role) values
  ('67000000-0000-4000-8000-000000000001', '67000000-0000-4000-8000-0000000000a1', 'owner'),
  ('67000000-0000-4000-8000-000000000002', '67000000-0000-4000-8000-0000000000a2', 'owner');

do $$
declare
  ta constant uuid := '67000000-0000-4000-8000-0000000000a1';
  tb constant uuid := '67000000-0000-4000-8000-0000000000a2';
  ua constant uuid := '67000000-0000-4000-8000-000000000001';
  ub constant uuid := '67000000-0000-4000-8000-000000000002';
  payload jsonb := '{"channel":"Canal de prueba","videos":[{"id":"plan-video-1"},{"id":"plan-video-2"}]}'::jsonb;
  script1 jsonb := '{"hook":"Pregunta de ejemplo","development":"Explicación de ejemplo para revisar.","closing":"Cierre de ejemplo"}'::jsonb;
  script2 jsonb := '{"hook":"Otra pregunta","development":"Otro desarrollo para revisar.","closing":"Otro cierre"}'::jsonb;
  first jsonb;
  duplicate jsonb;
  saved jsonb;
  claimed jsonb;
  busy jsonb;
  task uuid;
  retried jsonb;
begin
  -- Signed-in owner approves a package; repeating the same request returns the original row.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ua, 'email', 'creator-owner@example.test')::text, true);
  first := public.request_creator_execution(ta, payload);
  duplicate := public.request_creator_execution(ta, payload);
  task := (first->'task'->>'id')::uuid;
  perform pg_temp.expect((first->>'created')::boolean, 'first approval creates a task');
  perform pg_temp.expect(not (duplicate->>'created')::boolean and duplicate->'task'->>'id' = task::text, 'same content is idempotent');
  perform pg_temp.expect(first->'task'->>'status' = 'queued' and first->'task'->'result' = 'null'::jsonb, 'approved task is queued and has no generated result');
  -- A previous configuration block can be safely retried by approving the same content again.
  execute 'set local role service_role';
  claimed := public.claim_creator_execution(ta, task);
  perform public.finish_creator_execution(ta, task, 'blocked', 'prompt');
  execute 'set local role authenticated';
  retried := public.request_creator_execution(ta, payload);
  perform pg_temp.expect(not (retried->>'created')::boolean and retried->'task'->>'status' = 'queued' and retried->'task'->'statusReason' = 'null'::jsonb, 're-approval queues the same blocked task without creating a duplicate');
  duplicate := public.request_creator_execution(ta, payload);
  perform pg_temp.expect(not (duplicate->>'created')::boolean and duplicate->'task'->>'id' = task::text, 're-queued task remains idempotent');
  perform pg_temp.expect((select count(*) from public.creator_execution_tasks where tenant_id = ta) = 1, 'owner can read own task');
  perform pg_temp.expect((select count(*) from public.creator_execution_tasks where tenant_id = tb) = 0, 'owner cannot see another tenant task');
  perform pg_temp.expect(pg_temp.state_of(format('update public.creator_execution_tasks set status = %L where id = %L', 'completed', task)) = '42501', 'signed-in user cannot forge task state');
  reset role;

  -- Only the server capability can persist scripts; each output is tied to an approved video and tenant.
  execute 'set local role service_role';
  claimed := public.claim_creator_execution(ta, task);
  busy := public.claim_creator_execution(ta, task);
  perform pg_temp.expect(claimed->>'state' = 'claimed' and claimed->>'requestedBy' = ua::text, 'server claims the task and receives only its approved tenant payload');
  perform pg_temp.expect(busy->>'state' = 'busy', 'a second consumer cannot claim the live lease');
  saved := public.save_creator_script(ta, task, 'plan-video-1', script1);
  perform pg_temp.expect(saved->>'status' = 'running' and saved->'result'->'scripts' ? 'plan-video-1', 'first script is stored while the task remains running');
  saved := public.save_creator_script(ta, task, 'plan-video-1', script2);
  perform pg_temp.expect(saved->'result'->'scripts'->'plan-video-1' = script1, 'repeated save is idempotent and cannot replace a script');
  saved := public.save_creator_script(ta, task, 'plan-video-2', script2);
  perform pg_temp.expect(saved->>'status' = 'completed' and (select count(*) from jsonb_object_keys(saved->'result'->'scripts')) = 2, 'task completes only when every approved video has a saved script');
  perform pg_temp.expect(pg_temp.state_of(format('select public.save_creator_script(%L, %L, %L, %L::jsonb)', tb, task, 'plan-video-1', script1::text)) = 'P0002', 'server cannot save output against another tenant');
  perform pg_temp.expect(pg_temp.state_of(format('select public.save_creator_script(%L, %L, %L, %L::jsonb)', ta, task, 'plan-video-3', script1::text)) = '22023', 'server cannot save output for an unapproved video');
  reset role;

  -- The signed-in member can read the final result; another tenant cannot read it or call the server-only function.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', ub::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ub, 'email', 'creator-other@example.test')::text, true);
  perform pg_temp.expect((select count(*) from public.creator_execution_tasks where id = task) = 0, 'other tenant cannot read saved result');
  perform pg_temp.expect(pg_temp.state_of(format('select public.save_creator_script(%L, %L, %L, %L::jsonb)', ta, task, 'plan-video-1', script1::text)) = '42501', 'authenticated cannot execute server-only save function');
  perform pg_temp.expect(pg_temp.state_of(format('select public.claim_creator_execution(%L, %L)', ta, task)) = '42501', 'authenticated cannot claim a background execution');
  perform pg_temp.expect(pg_temp.state_of(format('select public.finish_creator_execution(%L, %L, %L, %L)', ta, task, 'failed', 'retry_exhausted')) = '42501', 'authenticated cannot change background execution state');
  reset role;

  -- Server-only state changes release the lease and preserve a concise failure code.
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ua, 'email', 'creator-owner@example.test')::text, true);
  duplicate := public.request_creator_execution(ta, payload || '{"version":2}'::jsonb);
  task := (duplicate->'task'->>'id')::uuid;
  reset role;
  execute 'set local role service_role';
  claimed := public.claim_creator_execution(ta, task);
  perform pg_temp.expect(claimed->>'state' = 'claimed', 'server claims a second task for the failure test');
  perform public.finish_creator_execution(ta, task, 'blocked', 'prompt');
  reset role;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claim.sub', ua::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', ua, 'email', 'creator-owner@example.test')::text, true);
  perform pg_temp.expect((select status = 'blocked' and status_reason = 'prompt' and execution_lease_until is null from public.creator_execution_tasks where id = task), 'blocked task records a reason and releases the lease');
  reset role;
end $$;
