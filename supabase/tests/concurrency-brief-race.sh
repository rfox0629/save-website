#!/usr/bin/env bash
# Concurrency test (USA-380): an author's edit or a Voice Alignment update
# racing a second reviewer's approval, with two REAL database connections.
#
# LOCAL ONLY. It runs psql inside the local Supabase database container
# (supabase_db_<project>), writes fictional "E2E fixture" rows, and deletes
# them at the end. It never connects to any other database.
#
#   supabase/tests/concurrency-brief-race.sh
#
# Each scenario: connection A takes the Brief's row lock inside a function
# and holds its transaction open for 2 seconds; connection B starts 0.5s later,
# must WAIT for the lock (proved by its elapsed time), and then sees A's
# committed result. Expected outcomes:
#   1. edit first     -> the approval of the older version is refused
#   2. approval first -> the edit withdraws that approval in its own transaction
#   3. approval first -> the Voice Alignment status change withdraws it
#   4. VA first       -> the approval of the older version is refused
set -euo pipefail

CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_save-website}"
if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Local Supabase database container '$CONTAINER' not found; start the local stack first." >&2
  exit 2
fi

psql_local() {
  docker exec -i "$CONTAINER" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"
}

PASS=0
FAIL=0
check() {
  if [ "$2" = "true" ]; then
    echo "PASS $1"
    PASS=$((PASS + 1))
  else
    echo "FAIL $1 (got: $2)"
    FAIL=$((FAIL + 1))
  fi
}

H1=$(printf '1%.0s' $(seq 64)); H2=$(printf '2%.0s' $(seq 64))
H3=$(printf '3%.0s' $(seq 64)); H4=$(printf '4%.0s' $(seq 64))
H5=$(printf '5%.0s' $(seq 64))

IDS=$(psql_local <<'SQL'
with u as (
  insert into auth.users (id, email, aud, role) values
    (gen_random_uuid(), 'e2e-race-author@example.test', 'authenticated', 'authenticated'),
    (gen_random_uuid(), 'e2e-race-reviewer@example.test', 'authenticated', 'authenticated')
  returning id, email
), o as (
  insert into public.organizations (legal_name) values ('E2E fixture: USA-380 race ministry') returning id
), a as (
  insert into public.applications (organization_id) select id from o returning id, organization_id
), b as (
  insert into public.donor_briefs (application_id, generated_at, generated_by, generated_actor_id, headline, slug)
  select a.id, now(), u.id, u.id, 'E2E fixture headline', 'e2e-race-380' from a, u where u.email like 'e2e-race-author%'
  returning id, application_id
), v as (
  insert into public.brief_versions (brief_id, application_id, version, content, content_hash)
  select b.id, b.application_id, 1, '{"fixture": "v1"}', repeat('1', 64) from b returning id
), s as (
  insert into public.voice_alignment_summaries (application_id, organization_id, summary, status)
  select a.id, a.organization_id, '{"fixture": "E2E"}', 'aligned' from a returning application_id
)
select (select id from u where email like 'e2e-race-author%') || ' ' ||
       (select id from u where email like 'e2e-race-reviewer%') || ' ' ||
       (select id from o) || ' ' || (select id from a) || ' ' || (select id from b) || ' ' || (select id from v);
SQL
)
read -r AUTHOR REVIEWER ORG APP BRIEF V1 <<<"$IDS"

cleanup() {
  docker exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres <<SQL >/dev/null
begin;
set local session_replication_role = replica;
delete from public.brief_approval_events where brief_id = '$BRIEF';
update public.donor_briefs set approved_version_id = null where id = '$BRIEF';
delete from public.brief_versions where brief_id = '$BRIEF';
delete from public.donor_briefs where id = '$BRIEF';
delete from public.voice_alignment_summaries where application_id = '$APP';
delete from public.applications where id = '$APP';
delete from public.organizations where id = '$ORG';
delete from auth.users where id in ('$AUTHOR', '$REVIEWER');
commit;
SQL
}
trap cleanup EXIT

# Runs SQL on connection B and prints "<elapsed seconds>|<result or ERROR: msg>".
timed_b() {
  local start end out
  start=$(date +%s.%N)
  if out=$(psql_local -c "$1" 2>&1); then :; else out="ERROR: ${out##*ERROR:  }"; fi
  end=$(date +%s.%N)
  printf '%s|%s\n' "$(echo "$end - $start" | bc)" "$out"
}
waited() { awk -v t="$1" 'BEGIN { print (t >= 1.2) ? "true" : "false" }'; }

latest_version() {
  psql_local -c "select id from public.brief_versions where brief_id = '$BRIEF' order by version desc limit 1"
}

# --- 1. Edit first; approval of v1 waits, then is refused ------------------
psql_local >/dev/null <<SQL &
begin;
select public.brief_save_edit('$BRIEF', '$V1', '{"headline": "E2E race edit 1"}', '{"fixture": "v2"}', '$H2',
  'donor-facing content changed (headline)', '$AUTHOR', 'E2E Author', null);
select pg_sleep(2);
commit;
SQL
A=$!
sleep 0.5
R=$(timed_b "select public.brief_approve('$BRIEF', '$V1', '$H1', '$REVIEWER', 'E2E Reviewer', null)")
wait $A
check "1. approval waited for the edit's lock" "$(waited "${R%%|*}")"
check "1. approval of the older version refused" \
  "$([[ "${R#*|}" == *"The Brief changed while it was being reviewed."* ]] && echo true || echo "${R#*|}")"
check "1. Brief left unapproved with version 2" \
  "$(psql_local -c "select approved_by is null and (select max(version) from public.brief_versions where brief_id = '$BRIEF') = 2 from public.donor_briefs where id = '$BRIEF'" | sed 's/^t$/true/;s/^f$/false/')"
V2=$(latest_version)

# --- 2. Approval first; the edit waits, then withdraws it ------------------
psql_local -c "update public.donor_briefs set published = true, published_at = now() where id = '$BRIEF'" >/dev/null
psql_local >/dev/null <<SQL &
begin;
select public.brief_approve('$BRIEF', '$V2', '$H2', '$REVIEWER', 'E2E Reviewer', null);
select pg_sleep(2);
commit;
SQL
A=$!
sleep 0.5
R=$(timed_b "select public.brief_save_edit('$BRIEF', '$V2', '{\"headline\": \"E2E race edit 2\", \"published\": false}', '{\"fixture\": \"v3\"}', '$H3', 'donor-facing content changed (headline)', '$AUTHOR', 'E2E Author', null)")
wait $A
check "2. edit waited for the approval's lock" "$(waited "${R%%|*}")"
check "2. edit reports the approval withdrawn" \
  "$(echo "${R#*|}" | grep -q '"revoked": true' && echo true || echo "${R#*|}")"
check "2. Brief unapproved and unpublished, withdrawn event names version 2" \
  "$(psql_local -c "select (select approved_by is null and not published from public.donor_briefs where id = '$BRIEF') and exists (select 1 from public.brief_approval_events where brief_id = '$BRIEF' and event = 'withdrawn' and version_id = '$V2')" | sed 's/^t$/true/;s/^f$/false/')"
V3=$(latest_version)

# --- 3. Approval first; the Voice Alignment change waits, then withdraws it -
psql_local >/dev/null <<SQL &
begin;
select public.brief_approve('$BRIEF', '$V3', '$H3', '$REVIEWER', 'E2E Reviewer', null);
update public.donor_briefs set published = true, published_at = now() where id = '$BRIEF';
select pg_sleep(2);
commit;
SQL
A=$!
sleep 0.5
R=$(timed_b "select public.voice_alignment_record_summary('$APP', '{\"fixture\": \"race\"}', 'misaligned', '$BRIEF', '$V3', '{\"fixture\": \"v4\"}', '$H4')")
wait $A
check "3. synthesis waited for the approval's lock" "$(waited "${R%%|*}")"
check "3. synthesis reports the published approval withdrawn" \
  "$(echo "${R#*|}" | grep -q '"revoked": true' && echo "${R#*|}" | grep -q '"was_published": true' && echo true || echo "${R#*|}")"
check "3. Brief unapproved and unpublished; synthesis saved" \
  "$(psql_local -c "select (select approved_by is null and not published from public.donor_briefs where id = '$BRIEF') and (select status = 'misaligned' from public.voice_alignment_summaries where application_id = '$APP')" | sed 's/^t$/true/;s/^f$/false/')"
V4=$(latest_version)

# --- 4. Voice Alignment first; approval of the older version waits, refused -
psql_local >/dev/null <<SQL &
begin;
select public.voice_alignment_record_summary('$APP', '{"fixture": "race 2"}', 'aligned', '$BRIEF', '$V4', '{"fixture": "v5"}', '$H5');
select pg_sleep(2);
commit;
SQL
A=$!
sleep 0.5
R=$(timed_b "select public.brief_approve('$BRIEF', '$V4', '$H4', '$REVIEWER', 'E2E Reviewer', null)")
wait $A
check "4. approval waited for the synthesis lock" "$(waited "${R%%|*}")"
check "4. approval of the version before the new status refused" \
  "$([[ "${R#*|}" == *"The Brief changed while it was being reviewed."* ]] && echo true || echo "${R#*|}")"
check "4. Brief unapproved" \
  "$(psql_local -c "select approved_by is null from public.donor_briefs where id = '$BRIEF'" | sed 's/^t$/true/;s/^f$/false/')"

echo "concurrency: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
