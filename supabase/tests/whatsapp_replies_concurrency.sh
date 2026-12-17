#!/usr/bin/env bash
# WhatsApp replies under concurrency (ADR-0045). Run after the migrations, with PGHOST, PGPORT, PGUSER, PGPASSWORD and PGDATABASE set:  bash supabase/tests/whatsapp_replies_concurrency.sh
# Expectations, checked at the end of each part (a failed one exits non-zero):
#   1. 20 sessions that ask approval for the same message leave ONE pending approval.
#   2. 20 sessions that approve it at once queue it ONCE.
#   3. 20 senders that claim at once hand the item to ONE of them.
#   4. 20 sessions that report the same rejection record it once, and 20 new proposals after it leave ONE pending approval.
#   5. An opt-out that arrives while the reply is being approved never leaves anything that could be sent.
#   6. Editing a proposal while it is being approved does not deadlock.
# Fictitious data only: it creates its own company and removes nothing else. Nothing is sent anywhere.
set -euo pipefail

T='71000000-0000-4000-8000-0000000000b1'
U='71000000-0000-4000-8000-000000000001'
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
psql_admin() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }
one() { psql_admin -c "$1"; }

psql_admin <<SQL
insert into auth.users (id, email) values ('$U', 'wa-conc@example.test') on conflict do nothing;
insert into public.tenants (id, name) values ('$T', 'WhatsApp Concurrencia') on conflict do nothing;
insert into public.memberships (user_id, tenant_id, role) values ('$U', '$T', 'owner') on conflict do nothing;
insert into public.integration_accounts (tenant_id, category, provider, display_name, status, external_account_id, inbound_key_hash)
values ('$T', 'conversation', 'whatsapp', 'WA Concurrencia', 'active', '710000000001', 'wa-conc-key');
SQL

inbound_sql() { # event, number, text
  echo "set role service_role;"
  echo "select public.ingest_inbound_event('wa-conc-key', 'whatsapp', '$1', true, jsonb_build_object('provider','whatsapp','externalEventId','$1','externalThreadId','$2','sender',jsonb_build_object('kind','whatsapp','providerScopedId','$2'),'content',jsonb_build_object('type','text','text','$3'),'businessPhoneNumberId','710000000001')) ->> 'status';"
}
owner_sql() { echo "set role authenticated;"; echo "select set_config('request.jwt.claim.sub', '$U', false);"; echo "$1"; }
conversation() { one "select id from public.conversations where tenant_id = '$T' and external_thread_id = '$1'"; }
last_in() { one "select id from public.messages where conversation_id = '$1' and direction = 'in' order by created_at desc, id desc limit 1"; }
ask_sql() { owner_sql "select public.request_customer_reply_approval('$1', '$2', 'Respuesta de prueba');"; }
decide_sql() { owner_sql "select public.decide_customer_reply_approval('$1', true, null);"; }
# runs the SQL of $2 in $1 sessions at once; each session's output and errors go to $TMP/$3.N
burst() {
  local n=$1 sql=$2 tag=$3 i
  for i in $(seq 1 "$n"); do ( printf '%s\n' "$sql" | psql_admin -f - > "$TMP/$tag.$i" 2>&1 || true ) & done
  wait
}

inbound_sql conc-1 50671000001 Consulta | psql_admin -f - > /dev/null
C=$(conversation 50671000001); M=$(last_in "$C")

# 1. the same proposal at once
burst 20 "$(ask_sql "$C" "$M")" ask
pending=$(one "select count(*) from public.approval_requests where conversation_id = '$C' and status = 'pending'")
total=$(one "select count(*) from public.approval_requests where conversation_id = '$C'")
if [ "$pending" -ne 1 ] || [ "$total" -ne 1 ]; then echo "FAIL: pending=$pending total=$total (want 1 and 1)"; exit 1; fi
echo "ok: 20 concurrent proposals, one pending approval"

# 2. the same approval at once
R=$(one "select id from public.approval_requests where conversation_id = '$C'")
burst 20 "$(decide_sql "$R")" decide
approved=$(cat "$TMP"/decide.* | grep -c '^approved_queued_not_sent$' || true)
queued=$(one "select count(*) from public.outbox_messages where conversation_id = '$C'")
messages=$(one "select count(*) from public.messages where conversation_id = '$C' and direction = 'out'")
if [ "$approved" -ne 1 ] || [ "$queued" -ne 1 ] || [ "$messages" -ne 1 ]; then echo "FAIL: approved=$approved queued=$queued messages=$messages (want 1, 1, 1)"; exit 1; fi
echo "ok: 20 concurrent approvals, queued once"

# 3. 20 senders claim at once
O=$(one "select id from public.outbox_messages where conversation_id = '$C'")
burst 20 "$(printf 'set role service_role;\nselect public.claim_whatsapp_outbox(50, 60);')" claim
holders=$(grep -l "$O" "$TMP"/claim.* | wc -l | tr -d ' ')
attempts=$(one "select attempts from public.outbox_messages where id = '$O'")
if [ "$holders" -ne 1 ] || [ "$attempts" -ne 1 ]; then echo "FAIL: holders=$holders attempts=$attempts (want 1 and 1)"; exit 1; fi
echo "ok: 20 concurrent claims, one holder"

# 4. the same rejection at once, then new proposals at once
K=$(one "select claim_token from public.outbox_messages where id = '$O'")
burst 20 "$(printf "set role service_role;\nselect public.complete_whatsapp_outbox('%s', '%s', 'rejected', null, 'invalid_recipient') ->> 'duplicate';" "$O" "$K")" done
first=$(cat "$TMP"/done.* | grep -c '^false$' || true)
repeats=$(cat "$TMP"/done.* | grep -c '^true$' || true)
logged=$(one "select count(*) from public.action_log where conversation_id = '$C' and action_kind = 'outbox.rejected'")
if [ "$first" -ne 1 ] || [ "$repeats" -ne 19 ] || [ "$logged" -ne 1 ]; then echo "FAIL: first=$first repeats=$repeats logged=$logged (want 1, 19, 1)"; exit 1; fi
burst 20 "$(ask_sql "$C" "$M")" again
pending=$(one "select count(*) from public.approval_requests where conversation_id = '$C' and status = 'pending'")
sendable=$(one "select count(*) from public.outbox_messages where conversation_id = '$C' and status in ('pending', 'sending')")
if [ "$pending" -ne 1 ] || [ "$sendable" -ne 0 ]; then echo "FAIL: pending=$pending sendable=$sendable (want 1 and 0)"; exit 1; fi
echo "ok: one rejection recorded; 20 new proposals, one pending approval and nothing queued"

# 5. an opt-out while the reply is being approved
N=15
for i in $(seq -w 1 $N); do
  inbound_sql "race-$i" "506710001$i" Consulta | psql_admin -f - > /dev/null
  c=$(conversation "506710001$i")
  ask_sql "$c" "$(last_in "$c")" | psql_admin -f - > /dev/null
done
for i in $(seq -w 1 $N); do
  c=$(conversation "506710001$i")
  r=$(one "select id from public.approval_requests where conversation_id = '$c' and status = 'pending'")
  ( decide_sql "$r" | psql_admin -f - > "$TMP/race-d.$i" 2>&1 || true ) &
  ( inbound_sql "race-stop-$i" "506710001$i" BAJA | psql_admin -f - > "$TMP/race-s.$i" 2>&1 || true ) &
done
wait
# a notification the database refused is delivered again by the provider
for i in $(seq -w 1 $N); do
  if ! grep -qE '^(accepted|duplicate)$' "$TMP/race-s.$i"; then inbound_sql "race-stop-$i" "506710001$i" BAJA | psql_admin -f - > /dev/null; fi
done
deadlocks=$(cat "$TMP"/race-* | grep -c '40P01' || true)
won=$(cat "$TMP"/race-d.* | grep -c '^approved_queued_not_sent$' || true)
printf 'set role service_role;\nselect public.claim_whatsapp_outbox(50, 60);\n' | psql_admin -f - > /dev/null
optouts=$(one "select count(*) from public.whatsapp_opt_outs where tenant_id = '$T'")
leftover=$(one "select count(*) from public.outbox_messages o join public.conversations c on c.id = o.conversation_id where o.tenant_id = '$T' and c.external_thread_id like '506710001%' and o.status <> 'cancelled'")
open_requests=$(one "select count(*) from public.approval_requests a join public.conversations c on c.id = a.conversation_id where a.tenant_id = '$T' and c.external_thread_id like '506710001%' and a.status = 'pending'")
if [ "$optouts" -ne "$N" ] || [ "$leftover" -ne 0 ]; then echo "FAIL: optouts=$optouts (want $N), sendable after the claim=$leftover (want 0)"; exit 1; fi
echo "ok: $N opt-outs against approvals: nothing left to send (approvals that won the race: $won, cancelled before any send; pending approvals left: $open_requests; deadlocks: $deadlocks)"
# 6. session A holds the conversation (the first lock of a proposal) while session B approves, then A edits the pending proposal
inbound_sql lock-1 50671000900 Consulta | psql_admin -f - > /dev/null
c=$(conversation 50671000900); m=$(last_in "$c")
ask_sql "$c" "$m" | psql_admin -f - > /dev/null
r=$(one "select id from public.approval_requests where conversation_id = '$c'")
( printf "begin;
select 1 from public.conversations where id = '%s' for update;
select pg_sleep(2);
set local role authenticated;
select set_config('request.jwt.claim.sub', '%s', true);
select public.request_customer_reply_approval('%s', '%s', 'Editada');
commit;
" "$c" "$U" "$c" "$m" | psql_admin -f - > "$TMP/lock-a" 2>&1 || true ) &
( { echo "select pg_sleep(0.8);"; decide_sql "$r"; } | psql_admin -f - > "$TMP/lock-b" 2>&1 || true ) &
wait
if grep -q '40P01' "$TMP/lock-a" "$TMP/lock-b"; then echo "FAIL: editing and approving deadlocked"; exit 1; fi
queued=$(one "select count(*) from public.outbox_messages where conversation_id = '$c'")
text=$(one "select payload -> 'text' ->> 'body' from public.outbox_messages where conversation_id = '$c'")
if [ "$queued" -ne 1 ] || [ "$text" != "Editada" ]; then echo "FAIL: queued=$queued text='$text' (want 1 and the edited text)"; exit 1; fi
echo "ok: editing while approving: no deadlock, the edit first and then one approval of the edited text"
echo "whatsapp_replies_concurrency: all checks passed"
