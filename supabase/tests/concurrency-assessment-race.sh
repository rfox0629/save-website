#!/usr/bin/env bash
# Concurrency test (USA-381): two people acting on one assessment at the same
# moment, with two REAL database connections.
#
# LOCAL ONLY. It runs psql inside the local Supabase database container
# (supabase_db_<project>), writes fictional "E2E fixture" rows, and deletes
# them at the end. It never connects to any other database.
#
#   supabase/tests/concurrency-assessment-race.sh
#
# Each scenario: A makes its change and holds the transaction open for 1.5
# seconds. B, 0.4 seconds later, prepares its change from the record as it still
# looks and tries to save it. B must WAIT (proved by its elapsed time) and then
# either be refused, because the record moved, or act on what A committed.
set -euo pipefail

CONTAINER="${SUPABASE_DB_CONTAINER:-supabase_db_save-website}"
if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
  echo "Local Supabase database container '$CONTAINER' not found; start the local stack first." >&2
  exit 2
fi

sql() { docker exec -i "$CONTAINER" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }

PASS=0
FAIL=0
check() {
  if [ "$2" = "t" ] || [ "$2" = "true" ]; then
    echo "PASS $1"
    PASS=$((PASS + 1))
  else
    echo "FAIL $1 (got: $2)"
    FAIL=$((FAIL + 1))
  fi
}

cleanup() {
  docker exec -i "$CONTAINER" psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -d postgres <<'SQL' >/dev/null 2>&1 || true
begin;
set local session_replication_role = replica;
create temp table gone on commit drop as select id from public.organizations where legal_name = 'E2E fixture: USA-381 race ministry';
create temp table gone_app on commit drop as select id from public.applications where organization_id in (select id from gone);
delete from public.score_components where score_id in (select id from public.scores where application_id in (select id from gone_app));
do $$ declare t text; begin
  for t in select c.table_name from information_schema.columns c join information_schema.tables b using (table_schema, table_name)
            where c.table_schema = 'public' and c.column_name = 'application_id' and b.table_type = 'BASE TABLE' loop
    execute format('delete from public.%I where application_id in (select id from gone_app)', t);
  end loop;
end $$;
delete from public.staff_audit_events where actor_email like 'e2e-race-%';
delete from public.applications where id in (select id from gone_app);
delete from public.organizations where id in (select id from gone);
delete from public.profiles where display_name like 'E2E race %';
delete from auth.users where email like 'e2e-race-%';
drop schema if exists e2e_race cascade;
commit;
SQL
}
cleanup
trap cleanup EXIT

sql <<'SQL' >/dev/null
create schema e2e_race;
create table e2e_race.ids (name text primary key, id uuid not null);
create function e2e_race.id(p text) returns uuid language sql stable as $$ select id from e2e_race.ids where name = p $$;
create function e2e_race.actor(p text) returns jsonb language sql stable as $$
  select jsonb_build_object('id', id, 'name', 'E2E race ' || p, 'email', 'e2e-race-' || p || '@example.test') from e2e_race.ids where name = p $$;
-- The server's plan, as the integrity test builds it (see that file).
create function e2e_race.document(p jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object('organization', p -> 'organization', 'brief', p -> 'brief',
    'externalChecks', jsonb_build_object('rows', (select jsonb_agg(jsonb_build_object('label', c ->> 'source', 'result', c ->> 'status')) from jsonb_array_elements(p -> 'checks') c)),
    'documents', (p #>> '{record,unreviewed_documents}')::int = 0) $$;
create function e2e_race.plan(p_mutate text default null) returns jsonb language plpgsql volatile as $$
declare v jsonb := public.brief_document_inputs(e2e_race.id('app'));
begin
  if p_mutate is not null then execute 'select ' || p_mutate using v into v; end if;
  if jsonb_typeof(v -> 'brief') = 'null' then return null; end if;
  return jsonb_build_object('inputs', v, 'document', e2e_race.document(v), 'hash', encode(sha256(convert_to(e2e_race.document(v)::text, 'utf8')), 'hex'));
end $$;
create function e2e_race.wording(p jsonb default '{}') returns jsonb language sql stable as $$
  select coalesce((select app_private.brief_wording(b) from public.donor_briefs b where application_id = e2e_race.id('app')),
    '{"cautions": [], "commendations": [], "headline": "E2E fixture headline", "include_voice_alignment": false, "ministry_description": null, "rationale": null, "recommendation_level": "Recommended", "voice_alignment_statement": null}'::jsonb) || p $$;
create function e2e_race.brief() returns public.donor_briefs language sql stable as $$ select b from public.donor_briefs b where application_id = e2e_race.id('app') $$;
create function e2e_race.edit(p_headline text, p_who text) returns jsonb language plpgsql as $$
declare
  v_was jsonb := (select app_private.brief_wording(b) from public.donor_briefs b where application_id = e2e_race.id('app'));
  v_now jsonb := e2e_race.wording(jsonb_build_object('headline', p_headline));
  v_plan jsonb := e2e_race.plan(format('jsonb_set($1, ''{brief}'', %L)', v_now || '{"generated_at": "2026-12-03T09:00:00.000Z"}'));
begin
  return public.brief_save(e2e_race.id('app'), v_was, v_now, 'e2e-race-' || e2e_race.id('app'), 'E2E edit', '{"relationships": "None"}', v_plan, e2e_race.actor(p_who));
end $$;
create function e2e_race.approve() returns jsonb language sql as $$
  select public.brief_review_approve(e2e_race.id('app'), public.brief_approval_basis(e2e_race.id('app')), '{"relationships": "None"}', e2e_race.plan(), e2e_race.actor('reviewer')) $$;
create function e2e_race.override(p_category text, p_score int, p_who text default 'admin') returns jsonb language sql as $$
  select public.assessment_override_score(e2e_race.id('app'), p_category, p_score, 'E2E fixture reason', e2e_race.plan(), e2e_race.actor(p_who)) $$;
create function e2e_race.check_site(p_status text) returns jsonb language sql as $$
  select public.assessment_save_check(e2e_race.id('app'), jsonb_build_object('id', e2e_race.id('web'), 'source', 'website', 'status', p_status, 'checked_at', '2026-12-04T08:00:00.000Z'),
    e2e_race.plan(format('jsonb_set($1, ''{checks}'', jsonb_build_array(%L::jsonb))', jsonb_build_object('id', e2e_race.id('web'), 'source', 'website', 'status', p_status,
      'checked_at', '2026-12-04T08:00:00.000Z', 'recorded_by_reviewer', true, 'raw_status', null))), e2e_race.actor('admin')) $$;
create function e2e_race.visit(p_status text) returns jsonb language sql as $$
  select public.assessment_save_engagement(e2e_race.id('app'), e2e_race.id('visit'), jsonb_build_object('status', p_status), e2e_race.plan(), e2e_race.actor('admin')) $$;
create function e2e_race.decide() returns jsonb language sql as $$
  select public.assessment_decide(e2e_race.id('app'), 'approved', 'E2E fixture decision', (e2e_race.brief()).approved_at, '{"relationships": "None"}', e2e_race.plan(), e2e_race.actor('admin')) $$;
create function e2e_race.publish(p boolean default true) returns jsonb language sql as $$
  select public.brief_set_published(e2e_race.id('app'), p, (e2e_race.brief()).approved_at, null, '{"relationships": "None"}', e2e_race.plan(), e2e_race.actor('author')) $$;
create function e2e_race.reopen(p boolean default true) returns jsonb language sql as $$
  select public.evidence_collection_set(e2e_race.id('app'), p, 'E2E fixture reason', e2e_race.plan(), e2e_race.actor('admin')) $$;
create function e2e_race.material() returns jsonb language sql as $$
  select public.assessment_report_material_change(e2e_race.id('app'), 'E2E fixture reason', e2e_race.plan(), e2e_race.actor('admin')) $$;
create function e2e_race.conflict(p_who text) returns jsonb language sql as $$
  select public.assessment_declare_conflict(e2e_race.id('app'), 'brief_author', 'brief_authoring', 'E2E fixture: a relative', e2e_race.actor(p_who)) $$;
create function e2e_race.send_to_ministry() returns jsonb language sql as $$
  select public.application_set_status(e2e_race.id('app'), 'under_review', 'more_info_requested',
    e2e_race.plan('jsonb_set($1, ''{record,application_status}'', ''"more_info_requested"'')'), e2e_race.actor('admin')) $$;
create function e2e_race.upload() returns jsonb language sql as $$
  insert into public.documents (application_id, document_type, file_name, storage_path) values (e2e_race.id('app'), 'budget', 'E2E.pdf', 'e2e') returning to_jsonb(documents) $$;
create function e2e_race.evaluate() returns jsonb language plpgsql as $$
declare v uuid := gen_random_uuid(); v_new jsonb;
begin
  v_new := jsonb_build_object('id', v, 'source', 'website', 'status', 'pass', 'checked_at', '2026-12-05T10:00:00.000Z', 'recorded_by_reviewer', false, 'raw_status', null);
  return public.assessment_record_evaluation(e2e_race.id('app'), jsonb_build_object(
    'replaces', (select jsonb_agg(id) from public.external_checks where application_id = e2e_race.id('app') and checked_by is null),
    'checks', jsonb_build_array(v_new || '{"summary": "E2E"}'), 'score', jsonb_build_object('id', gen_random_uuid(), 'calculated_at', now(), 'total_score', 75)),
    e2e_race.plan(format('jsonb_set(jsonb_set($1, ''{checks}'', jsonb_build_array(%L::jsonb)), ''{record,scores}'', ''2'')', v_new)), null);
end $$;
create function e2e_race.remove(p_who text, p_by text) returns jsonb language sql as $$
  select to_jsonb(public.staff_account_change('staff_deactivated', e2e_race.id(p_who), null, null, null, 'E2E fixture reason', e2e_race.actor(p_by))::text) $$;

create function e2e_race.proposal() returns public.decline_proposals language sql stable as $$
  select d from public.decline_proposals d where application_id = e2e_race.id('app') order by proposed_at desc limit 1 $$;
create function e2e_race.propose(p_who text) returns jsonb language sql as $$
  select public.assessment_propose_decline(e2e_race.id('app'), 'E2E fixture reasons', '{"relationships": "None"}', e2e_race.actor(p_who)) $$;
create function e2e_race.decline(p_who text) returns jsonb language sql as $$
  select public.assessment_approve_decline(e2e_race.id('app'), (e2e_race.proposal()).id, '{"relationships": "None"}', e2e_race.actor(p_who)) $$;
create function e2e_race.send_back(p_who text) returns jsonb language sql as $$
  select public.assessment_send_back_decline(e2e_race.id('app'), (e2e_race.proposal()).id, 'E2E fixture reason', '{"relationships": "None"}', e2e_race.actor(p_who)) $$;

-- One assessment, reset before each scenario to the state it starts from.
create function e2e_race.fresh(p_until text) returns void language plpgsql as $$
declare v_org uuid; v_app uuid; v uuid; w text;
begin
  delete from e2e_race.ids where name in ('app', 'web', 'visit');
  if not exists (select 1 from e2e_race.ids where name = 'admin') then
    foreach w in array array['admin', 'second', 'author', 'reviewer'] loop
      insert into e2e_race.ids values (w, gen_random_uuid());
      insert into auth.users (id, email, aud, role) values (e2e_race.id(w), 'e2e-race-' || w || '@example.test', 'authenticated', 'authenticated');
      insert into public.profiles (id, role, display_name) values (e2e_race.id(w), case when w in ('admin', 'second') then 'admin' else 'reviewer' end, 'E2E race ' || w);
    end loop;
  end if;
  -- An earlier scenario closed one of these accounts.
  update public.profiles set deactivated_at = null where display_name like 'E2E race %' and deactivated_at is not null;
  insert into public.organizations (legal_name) values ('E2E fixture: USA-381 race ministry') returning id into v_org;
  insert into public.applications (organization_id, status) values (v_org, 'under_review') returning id into v_app;
  insert into e2e_race.ids values ('app', v_app);
  insert into public.vetting_responses (application_id, submitted_at) values (v_app, now());
  insert into public.external_checks (application_id, source, status, checked_at) values (v_app, 'website', 'pass', '2026-12-01T10:00:00Z') returning id into v;
  insert into e2e_race.ids values ('web', v);
  insert into public.diligence_engagements (application_id, organization_id, kind, status) values (v_app, v_org, 'onsite_visit', 'scheduled') returning id into v;
  insert into e2e_race.ids values ('visit', v);
  insert into public.scores (application_id, total_score, leadership_score, doctrine_score, governance_score, financial_score, fruit_score, external_trust_score)
    values (v_app, 75, 15, 10, 10, 15, 15, 10);
  if p_until = 'evidence' then return; end if;
  if p_until = 'proposed' then perform e2e_race.propose('reviewer'); return; end if;
  perform e2e_race.edit('E2E fixture headline', 'author');
  if p_until = 'draft' then return; end if;
  perform e2e_race.approve();
  if p_until = 'approved' then return; end if;
  perform e2e_race.decide();
  if p_until = 'decided' then return; end if;
  perform e2e_race.publish();
end $$;
SQL

# race <state to start from> <A's change> <B's change>
#   sets WAITED (did B wait?) and B (B's answer, or "ERROR: …")
race() {
  sql -c "select e2e_race.fresh('$1')" >/dev/null
  printf 'begin; select e2e_race.%s; select pg_sleep(1.5); commit;' "$2" | sql >/dev/null &
  local a=$! start end
  sleep 0.4
  start=$(date +%s.%N)
  if B=$(sql -c "select e2e_race.$3" 2>&1); then :; else B="ERROR: ${B##*ERROR:  }"; fi
  end=$(date +%s.%N)
  wait "$a"
  WAITED=$(awk -v a="$start" -v b="$end" 'BEGIN { print (b - a >= 0.8) ? "true" : "false" }')
  check "$SCENARIO: the second person waited" "$WAITED"
}
refused() { check "$SCENARIO: $1" "$([[ "$B" == "ERROR: "*"$2"* ]] && echo true || echo "$B")"; }
holds() { check "$SCENARIO: $1" "$(sql -c "select $2")"; }

# Donors read a Brief only while it is published AND approved on the version
# that matches the record. True when that is so, or nothing is published.
SAFE="not (e2e_race.brief()).published or ((e2e_race.brief()).approved_by is not null and exists (
  select 1 from public.brief_versions v where v.id = (e2e_race.brief()).approved_version_id and v.content_hash = e2e_race.plan() ->> 'hash'
  and v.version = (select max(version) from public.brief_versions where brief_id = v.brief_id)))"

SCENARIO="1. override, then approval"
race draft "override('financial', 5)" "approve()"
refused "the approval is refused: the score moved" "The score or the record behind this Brief changed"
holds "nothing is approved" "(e2e_race.brief()).approved_by is null"

SCENARIO="2. approval, then override"
race draft "approve()" "override('financial', 5)"
holds "the override withdraws the approval" "(e2e_race.brief()).approved_by is null and exists (select 1 from public.brief_approval_events where application_id = e2e_race.id('app') and event = 'withdrawn')"

SCENARIO="3. external check, then approval"
race draft "check_site('flag')" "approve()"
refused "the approval is refused: the Brief moved" "The Brief changed"

SCENARIO="4. publication, then external check"
race decided "publish()" "check_site('flag')"
holds "the change unpublishes what was just published" "not (e2e_race.brief()).published and (e2e_race.brief()).approved_by is null"

SCENARIO="5. external check, then publication"
race decided "check_site('flag')" "publish()"
refused "the publication is refused" "A second reviewer must approve"
holds "nothing is published" "not (e2e_race.brief()).published"

SCENARIO="6. visit changed, then approval"
race draft "visit('completed')" "approve()"
refused "the approval is refused: what it rested on moved" "The score or the record behind this Brief changed"

SCENARIO="7. evidence reopened, then publication"
race decided "reopen()" "publish()"
refused "the publication is refused" "A second reviewer must approve"

SCENARIO="8. publication, then evidence reopened"
race decided "publish()" "reopen()"
holds "reopening unpublishes it" "not (e2e_race.brief()).published and (select evidence_reopened_at is not null from public.applications where id = e2e_race.id('app'))"

SCENARIO="9. decision, then upload"
race approved "decide()" "upload()"
refused "the upload is refused: evidence closed" "Document uploads are closed"
holds "no document was added" "not exists (select 1 from public.documents where application_id = e2e_race.id('app'))"

SCENARIO="10. upload, then decision"
race approved "upload()" "decide()"
refused "the decision is refused: there is new evidence" "The ministry added a document after the Brief was approved"
holds "no decision was recorded" "(select decision is null from public.applications where id = e2e_race.id('app'))"

SCENARIO="11. two edits"
race draft "edit('E2E first', 'author')" "edit('E2E second', 'second')"
refused "the later edit is refused, not merged over the first" "The Brief changed while you were editing it"
holds "the first edit stands, by its author" "(e2e_race.brief()).headline = 'E2E first' and (e2e_race.brief()).generated_by = e2e_race.id('author')"

SCENARIO="12. two first drafts"
race evidence "edit('E2E first', 'author')" "edit('E2E second', 'second')"
refused "the later draft is refused" "The Brief changed while you were editing it"
holds "one Brief exists" "(select count(*) from public.donor_briefs where application_id = e2e_race.id('app')) = 1"

SCENARIO="13. first draft, then external check"
race evidence "edit('E2E first', 'author')" "check_site('flag')"
refused "the check is refused until it includes the Brief" "The Brief changed"

SCENARIO="14. two overrides"
race draft "override('financial', 5)" "override('fruit', 5, 'second')"
holds "both are kept, and the total counts both" "(select financial_score = 5 and fruit_score = 5 and total_score = 55 from public.scores where application_id = e2e_race.id('app'))"
holds "each has its own history" "(select count(*) from public.staff_audit_events where application_id = e2e_race.id('app') and action = 'score_overridden') = 2"

SCENARIO="15. reviewer's check, then an evaluation run"
race draft "check_site('flag')" "evaluate()"
refused "the run is refused, and tries again" "An external check changed while the evaluation was running"
holds "the reviewer's result stands" "(select status = 'flag' and checked_by is not null from public.external_checks where id = e2e_race.id('web'))"

SCENARIO="16. two approvals"
race draft "approve()" "approve()"
refused "the second is refused" "This Brief is already approved"

SCENARIO="17. edit, then publication"
race decided "edit('E2E changed', 'author')" "publish()"
refused "the publication is refused" "A second reviewer must approve"
holds "donors see nothing out of date" "$SAFE"

SCENARIO="18. two administrators removing each other"
race draft "remove('second', 'admin')" "remove('admin', 'second')"
refused "the second is refused" "Only active SAVE staff can do this"
holds "an administrator remains" "exists (select 1 from public.profiles where id = e2e_race.id('admin') and deactivated_at is null)"

SCENARIO="19. the author declares a conflict, then approval"
race draft "conflict('author')" "approve()"
refused "the approval is refused" "has declared a conflict of interest"

SCENARIO="20. publication, then the author declares a conflict"
race decided "publish()" "conflict('author')"
holds "the declaration unpublishes it" "not (e2e_race.brief()).published and (e2e_race.brief()).approved_by is null"

SCENARIO="21. sent back to the ministry, then decision"
race approved "send_to_ministry()" "decide()"
refused "the decision is refused" "A second reviewer must approve"

SCENARIO="22. material change, then publication"
race decided "material()" "publish()"
refused "the publication is refused" "A second reviewer must approve"
holds "nothing is published" "not (e2e_race.brief()).published"

SCENARIO="23. publication, then material change"
race decided "publish()" "material()"
holds "the report unpublishes it and reopens the assessment" "not (e2e_race.brief()).published and (e2e_race.brief()).approved_by is null and (select evidence_reopened_at is not null from public.applications where id = e2e_race.id('app'))"

DECIDED="(select count(*) from public.staff_audit_events where application_id = e2e_race.id('app') and action = 'decision_recorded')"

SCENARIO="24. two people approve one decline"
race proposed "decline('admin')" "decline('second')"
refused "the second is refused" "no longer open"
holds "one decision is recorded" "$DECIDED = 1 and (e2e_race.proposal()).outcome_actor_id = e2e_race.id('admin')"

SCENARIO="25. a decline is sent back, then approved"
race proposed "send_back('admin')" "decline('second')"
refused "the approval is refused" "no longer open"
holds "nothing is declined" "$DECIDED = 0 and (select decision is null from public.applications where id = e2e_race.id('app'))"

SCENARIO="26. a check changes, then the decline is approved"
race proposed "check_site('flag')" "decline('admin')"
refused "the approval is refused" "changed after this was proposed"
holds "nothing is declined" "$DECIDED = 0"

SCENARIO="27. two people propose declining"
race evidence "propose('reviewer')" "propose('admin')"
refused "the second is refused" "already proposed"

SCENARIO="28. a decline is proposed, then the assessment is completed"
race approved "propose('reviewer')" "decide()"
refused "the decision is refused" "A decline is proposed"

SCENARIO="29. the proposer declares a conflict, then the decline is approved"
race proposed "conflict('reviewer')" "decline('admin')"
refused "the approval is refused" "has since declared a conflict"

SCENARIO="30. a document arrives while a decline is approved"
race proposed "decline('admin')" "upload()"
refused "the document is refused" ""

echo "concurrency: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
