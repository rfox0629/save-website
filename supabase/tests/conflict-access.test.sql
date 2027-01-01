-- Database test: a declared conflict of interest closes a ministry's assessment
-- to that person, and to nobody else (USA-378).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/conflict-access.test.sql
--
-- Every read acts as a real session does: the authenticated role with that
-- person's claims. Sessions have no column rights on most of these tables; the
-- test gives them, so that it is the policy that decides here. What declined
-- applications publish is covered by assessment-integrity.test.sql.

\o /dev/null
begin;

create temp table _results (n serial, check_name text, ok boolean, detail text);
create temp table _ids (name text primary key, id uuid not null default gen_random_uuid());

create function pg_temp.id(p_name text) returns uuid language sql stable
  as $$ select id from _ids where name = p_name $$;
create function pg_temp.actor(p_name text) returns jsonb language sql stable as $$
  select jsonb_build_object('id', id, 'name', 'E2E ' || p_name, 'email', 'e2e-378-' || p_name || '@example.test') from _ids where name = p_name
$$;
create function pg_temp.report(p_name text, p_ok boolean, p_detail text default null)
returns void language sql as $$
  insert into _results (check_name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail)
$$;

-- What a statement returns, or why it is refused. Its effect is undone.
create function pg_temp.try(p_role text, p_who text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p_who), 'role', p_role, 'aal', 'aal2')::text, true);
    perform set_config('role', p_role, true);
    execute p_sql into v;
    raise exception using errcode = 'E2E00', message = coalesce(v, 'null');
  exception
    when sqlstate 'E2E00' then return sqlerrm;
    when others then return sqlstate || ' ' || sqlerrm;
  end;
end $$;

-- 1. The fixture: a ministry with two applications, and another ministry ----------

insert into _ids (name) select unnest(array[
  'org', 'other_org', 'app', 'second_app', 'other_app', 'brief', 'score',
  'ministry', 'donor', 'reviewer', 'admin', 'conflicted', 'conflictedadmin']);
insert into auth.users (id, instance_id, aud, role, email)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e2e-378-' || name || '@example.test'
  from _ids where name in ('ministry', 'donor', 'reviewer', 'admin', 'conflicted', 'conflictedadmin');
insert into public.organizations (id, legal_name) values
  (pg_temp.id('org'), 'E2E Fixture Ministry'), (pg_temp.id('other_org'), 'E2E Other Fixture Ministry');
insert into public.profiles (id, role, organization_id, display_name) values
  (pg_temp.id('ministry'), 'ministry', pg_temp.id('org'), null),
  (pg_temp.id('donor'), 'donor', null, null),
  (pg_temp.id('reviewer'), 'reviewer', null, 'E2E reviewer'),
  (pg_temp.id('admin'), 'admin', null, 'E2E admin'),
  (pg_temp.id('conflicted'), 'reviewer', null, 'E2E conflicted'),
  (pg_temp.id('conflictedadmin'), 'admin', null, 'E2E conflicted admin');
insert into public.applications (id, organization_id, status) values
  (pg_temp.id('app'), pg_temp.id('org'), 'under_review'),
  (pg_temp.id('second_app'), pg_temp.id('org'), 'inquiry_submitted'),
  (pg_temp.id('other_app'), pg_temp.id('other_org'), 'under_review');

create temp table _tables (name text primary key);
do $$
declare a uuid; o uuid; v_brief uuid; v_score uuid;
begin
  foreach a in array array[pg_temp.id('app'), pg_temp.id('other_app')] loop
    select organization_id into o from public.applications where id = a;
    v_brief := gen_random_uuid(); v_score := gen_random_uuid();
    insert into public.inquiry_responses (application_id, submitted_at) values (a, now());
    insert into public.vetting_responses (application_id, submitted_at) values (a, now());
    insert into public.documents (application_id, document_type, file_name, storage_path) values (a, 'budget', 'E2E.pdf', o || '/E2E.pdf');
    insert into public.reviewer_notes (application_id, reviewer_id, note) values (a, pg_temp.id('reviewer'), 'E2E fixture note');
    insert into public.scores (id, application_id, total_score) values (v_score, a, 80);
    insert into public.score_components (score_id, category, criterion, max_points, awarded_points) values (v_score, 'leadership', 'E2E', 20, 16);
    insert into public.risk_flags (application_id, severity, category, flag_code, description) values (a, 'medium', 'external', 'E2E_FLAG', 'E2E fixture');
    insert into public.external_checks (application_id, source, status) values (a, 'website', 'pass');
    insert into public.inquiry_events (application_id, kind) values (a, 'submitted');
    insert into public.diligence_engagements (application_id, organization_id, kind, status) values (a, o, 'onsite_visit', 'scheduled');
    insert into public.roadmap_items (application_id, organization_id, title) values (a, o, 'E2E fixture');
    insert into public.voice_alignment_requests (application_id, organization_id, request_type, respondent_name, respondent_email) values (a, o, 'internal', 'E2E', 'e2e-378-va@example.test');
    insert into public.voice_alignment_summaries (application_id, organization_id, summary, status) values (a, o, '{"fixture": "E2E"}', 'aligned');
    insert into public.donor_briefs (id, application_id, headline) values (v_brief, a, 'E2E fixture draft');
    insert into public.brief_versions (brief_id, application_id, version, content_hash, content) values (v_brief, a, 1, repeat('a', 64), '{"cautions": []}');
    insert into public.brief_approval_events (brief_id, application_id, event) values (v_brief, a, 'changes_requested');
    insert into public.staff_audit_events (application_id, action, actor_id) values (a, 'status_changed', pg_temp.id('reviewer'));
    insert into public.assessment_record_history (application_id, table_name, record_id, operation, previous) values (a, 'scores', v_score, 'changed', '{}');
    insert into public.decline_proposals (application_id, reasons, basis, proposed_actor_id) values (a, 'E2E fixture reasons', '{}', pg_temp.id('reviewer'));
    insert into public.assessment_declarations (application_id, role, stage, declarant_id, relationships, has_disqualifying_conflict)
      values (a, 'assessment_lead', 'inquiry_approval', pg_temp.id('reviewer'), 'None', false);
  end loop;
end $$;
insert into _tables select unnest(array[
  'inquiry_responses', 'vetting_responses', 'documents', 'reviewer_notes', 'scores', 'risk_flags',
  'external_checks', 'inquiry_events', 'diligence_engagements', 'roadmap_items', 'voice_alignment_requests',
  'voice_alignment_summaries', 'donor_briefs', 'brief_versions', 'brief_approval_events', 'staff_audit_events',
  'assessment_record_history', 'assessment_declarations', 'decline_proposals']);
do $$ declare t text; begin
  for t in select name from _tables loop execute format('grant select on public.%I to authenticated', t); end loop;
  grant select on public.score_components to authenticated;
end $$;

-- Rows of a table this person reads about an application.
create function pg_temp.reads(p_who text, p_table text, p_app text) returns text language sql as $$
  select pg_temp.try('authenticated', p_who, case when p_table = 'score_components'
    then format('select count(*) from public.score_components c where c.score_id in (select %L::uuid)', (select s.id from public.scores s where s.application_id = pg_temp.id(p_app)))
    else format('select count(*) from public.%I where application_id = %L', p_table, pg_temp.id(p_app)) end)
$$;
insert into _tables values ('score_components');

-- 2. Before anyone declares: staff read everything -----------------------------------

select pg_temp.report('before: ' || who || ' reads ' || name, pg_temp.reads(who, name, 'app') = '1', pg_temp.reads(who, name, 'app'))
  from _tables, unnest(array['reviewer', 'admin', 'conflicted', 'conflictedadmin']) who;

-- 3. Declared, at any time, on the ministry's other application ------------------------

select pg_temp.report('declare: works for ' || who || ' before anything is decided', r = '{"revoked": false, "was_published": false}', r)
  from unnest(array['conflicted', 'conflictedadmin']) who,
  lateral pg_temp.try('service_role', who, format(
    'select public.assessment_declare_conflict(%L, ''staff_member'', ''stepping_aside'', ''E2E: founded it'', %L)', pg_temp.id('second_app'), pg_temp.actor(who))) r;
do $$ declare who text; begin
  foreach who in array array['conflicted', 'conflictedadmin'] loop
    perform public.assessment_declare_conflict(pg_temp.id('second_app'), 'staff_member', 'stepping_aside', 'E2E: founded it', pg_temp.actor(who));
  end loop;
end $$;
-- A later "no conflict" opens nothing.
insert into public.assessment_declarations (application_id, role, stage, declarant_id, relationships, has_disqualifying_conflict)
  values (pg_temp.id('app'), 'assessment_lead', 'inquiry_approval', pg_temp.id('conflicted'), 'None', false);

select pg_temp.report('conflict: ' || who || ' reads no ' || name,
    pg_temp.reads(who, name, 'app') = case when name = 'assessment_declarations' and who = 'conflicted' then '1' else '0' end, pg_temp.reads(who, name, 'app'))
  from _tables, unnest(array['conflicted', 'conflictedadmin']) who;
select pg_temp.report('conflict: ' || who || ' still reads another ministry''s ' || name, pg_temp.reads(who, name, 'other_app') = '1', pg_temp.reads(who, name, 'other_app'))
  from _tables, unnest(array['conflicted', 'conflictedadmin']) who;
select pg_temp.report('conflict: colleagues still read ' || name,
    pg_temp.reads(who, name, 'app') = case when name = 'assessment_declarations' then '2' else '1' end, pg_temp.reads(who, name, 'app'))
  from _tables, unnest(array['reviewer', 'admin']) who;
select pg_temp.report('conflict: ' || who || ' still sees that the application exists',
  pg_temp.try('authenticated', who, format('select status from public.applications where id = %L', pg_temp.id('app'))) = 'under_review')
  from unnest(array['conflicted', 'conflictedadmin']) who;
select pg_temp.report('conflict: they still see what they declared themselves',
  pg_temp.try('authenticated', 'conflicted', format('select relationships from public.assessment_declarations where application_id = %L', pg_temp.id('second_app'))) = 'E2E: founded it');

-- 4. The ministry, and donors ------------------------------------------------------------

select pg_temp.report('ministry: reads its own ' || name || ' as before', pg_temp.reads('ministry', name, 'app') = '1', pg_temp.reads('ministry', name, 'app'))
  from unnest(array['inquiry_responses', 'vetting_responses', 'documents']) name;
select pg_temp.report('ministry: saves its inquiry as before', r = 'E2E saved', r)
  from pg_temp.try('authenticated', 'ministry', format('insert into public.inquiry_responses (application_id, lead_name) values (%L, ''E2E saved'') returning lead_name', pg_temp.id('second_app'))) r;
select pg_temp.report(who || ': reads no ' || name, pg_temp.reads(who, name, 'app') = '0', pg_temp.reads(who, name, 'app'))
  from _tables, unnest(array['donor', 'ministry']) who
 where not (who = 'ministry' and name in ('inquiry_responses', 'vetting_responses', 'documents'));

-- 5. The server's own functions ------------------------------------------------------------

select pg_temp.report('open: refused to ' || who || ' (' || action || ')', r like 'PT403 You declared a conflict of interest%', r)
  from unnest(array['conflicted', 'conflictedadmin']) who, unnest(array['document_opened', 'voice_alignment_responses_viewed']) action,
  lateral pg_temp.try('service_role', who, format('select public.staff_record_access(%L, %L, null, %L)', pg_temp.id('app'), action, pg_temp.actor(who))) r;
select pg_temp.report('open: recorded for a colleague', pg_temp.try('service_role', 'reviewer',
  format('select public.staff_record_access(%L, ''document_opened'', null, %L)', pg_temp.id('app'), pg_temp.actor('reviewer'))) = '');
select pg_temp.report('act: refused on the ministry''s other application', r like 'PT403 You declared a conflict of interest%', r)
  from pg_temp.try('service_role', 'conflicted', format('select public.assessment_add_note(%L, null, ''E2E fixture note'', false, null, %L)', pg_temp.id('app'), pg_temp.actor('conflicted'))) r;
select pg_temp.report('hand over: they can assign a colleague', pg_temp.try('service_role', 'conflictedadmin',
  format('select public.application_assign_reviewer(%L, %L, %L)', pg_temp.id('app'), pg_temp.id('reviewer'), pg_temp.actor('conflictedadmin'))) = '');
select pg_temp.report('hand over: never to someone with a conflict', r like 'PT400 That reviewer has declared a conflict%', r)
  from pg_temp.try('service_role', 'admin', format('select public.application_assign_reviewer(%L, %L, %L)', pg_temp.id('app'), pg_temp.id('conflicted'), pg_temp.actor('admin'))) r;
select pg_temp.report('list: the server gets every application of that ministry, and no other',
  (select array_agg(c order by c) from public.staff_conflicts(pg_temp.id('conflicted')) c)
    = (select array_agg(id order by id) from public.applications where organization_id = pg_temp.id('org'))
  and not exists (select 1 from public.staff_conflicts(pg_temp.id('reviewer'))));
select pg_temp.report('list: no session can ask about a colleague', pg_temp.try('authenticated', 'admin',
  format('select count(*) from public.staff_conflicts(%L)', pg_temp.id('conflicted'))) like '42501%'
  and pg_temp.try('authenticated', 'admin', format('select app_private.has_declared_conflict(%L, %L)', pg_temp.id('app'), pg_temp.id('conflicted'))) like '42501%');

-- Every staff policy on an assessment's material asks. A new table needs one too.
select pg_temp.report('policies: ' || tablename || ' asks about a conflict', qual like '%i_declared_conflict%', policyname)
  from pg_policies
 where schemaname = 'public' and qual like '%reviewer%'
   and tablename not in ('applications', 'organizations', 'profiles');

\o
\pset tuples_only on
\pset format unaligned
select 'FAIL ' || check_name || coalesce(' [' || detail || ']', '') from _results where not ok order by n;
select case when bool_and(ok) then 'ALL PASS' else count(*) filter (where not ok) || ' FAILED' end || ' (' || count(*) || ' checks)' from _results;
do $$ begin if exists (select 1 from _results where not ok) then raise exception 'conflict-access: some checks failed'; end if; end $$;

rollback;
