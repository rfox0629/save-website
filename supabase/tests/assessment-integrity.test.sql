-- Database test: every staff change to an assessment is one transaction, is
-- refused to anyone who may not make it, and leaves its history (USA-381).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/assessment-integrity.test.sql
--
-- How: one fictional ministry is assessed, its Brief approved, decided and
-- published through the real functions. Then every change staff can make is put
-- through the same matrix, starting each time from that published Brief:
--   * it works, records the Brief version it produces, withdraws and
--     unpublishes when it should, and writes exactly one history event;
--   * for EVERY table it writes to, that write is made to fail: nothing at all
--     is saved (every table's fingerprint is unchanged);
--   * built on a record that has since changed: refused, nothing saved;
--   * tried by a donor, a ministry, a deactivated reviewer, a stranger, or a
--     reviewer who declared a conflict: refused, nothing saved.
-- Individual rules follow the matrix. Two people acting at the same moment are
-- covered with real connections by concurrency-assessment-race.sh.

\o /dev/null
begin;

create temp table _results (n serial, check_name text, ok boolean, detail text);
create temp table _ids (name text primary key, id uuid not null);

create function pg_temp.id(p_name text) returns uuid language sql stable
  as $$ select id from _ids where name = p_name $$;

create function pg_temp.actor(p_name text) returns jsonb language sql stable as $$
  select jsonb_build_object('id', id, 'name', 'E2E ' || p_name, 'email', 'e2e-' || p_name || '-381@example.test')
    from _ids where name = p_name
$$;

create function pg_temp.report(p_name text, p_ok boolean, p_detail text default null)
returns void language sql as $$
  insert into _results (check_name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail)
$$;

-- Every row of every public table, so "nothing was saved" means exactly that.
create function pg_temp.table_marks() returns jsonb language plpgsql as $$
declare t regclass; v_mark text; v_all jsonb := '{}';
begin
  for t in select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from %s x', t) into v_mark;
    v_all := v_all || jsonb_build_object(t::text, v_mark);
  end loop;
  return v_all;
end $$;

-- A stand-in for the server's Brief document: what donors would read, and
-- nothing else, so a change they would not see gives the same hash.
create function pg_temp.document(p_inputs jsonb) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'fixture', 'E2E fixture document',
    'organization', p_inputs -> 'organization',
    'brief', p_inputs -> 'brief',
    'externalChecks', jsonb_build_object('rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'label', c ->> 'source',
               'result', case when c ->> 'status' in ('flag', 'fail') then 'Potential concern' else 'Verified' end
             ) order by c ->> 'source')
        from (select distinct on (value ->> 'source') value as c
                from jsonb_array_elements(p_inputs -> 'checks') with ordinality e(value, n)
               order by value ->> 'source', n) latest
    ), '[]'::jsonb)),
    'diligence', jsonb_build_object(
      'approved', (p_inputs #>> '{record,inquiry_approved}')::boolean,
      'application', (p_inputs #>> '{record,complete_application_received}')::boolean,
      'scored', (p_inputs #>> '{record,scores}')::int > 0,
      'flags', (p_inputs #>> '{record,open_flags}')::int = 0,
      'documents', (p_inputs #>> '{record,documents}')::int > 0
                   and (p_inputs #>> '{record,unreviewed_documents}')::int = 0,
      'notes', (p_inputs #>> '{record,notes}')::int > 0
    )
  )
$$;

-- The server's plan: the inputs as they are now, with the planned change.
create function pg_temp.plan(p_mutate text default null) returns jsonb language plpgsql as $$
declare v jsonb := public.brief_document_inputs(pg_temp.id('app'));
begin
  if p_mutate is not null then
    execute 'select ' || p_mutate using v into v;
  end if;
  if jsonb_typeof(v -> 'brief') = 'null' then
    return null;
  end if;
  return jsonb_build_object(
    'inputs', v,
    'document', pg_temp.document(v),
    'hash', encode(sha256(convert_to(pg_temp.document(v)::text, 'utf8')), 'hex')
  );
end $$;

-- {approval} is the approval the page would show: the one standing now.
create function pg_temp.fill(p_call text, p_actor jsonb, p_plan jsonb) returns text language sql as $$
  select replace(replace(replace(p_call, '{actor}', quote_literal(p_actor) || '::jsonb'),
                 '{plan}', coalesce(quote_literal(p_plan) || '::jsonb', 'null')),
                 '{approval}', coalesce((select quote_literal(b.approved_at) || '::timestamptz' from public.donor_briefs b
                                          where b.application_id = pg_temp.id('app')), 'null'))
$$;

-- Runs a call as the server does, and keeps its effect.
create function pg_temp.run(p_call text, p_actor text, p_mutate text default null)
returns jsonb language plpgsql as $$
declare v_sql text := pg_temp.fill(p_call, pg_temp.actor(p_actor), pg_temp.plan(p_mutate)); r text;
begin
  perform set_config('role', 'service_role', true);
  execute v_sql into r;
  perform set_config('role', 'none', true);
  return nullif(r, '')::jsonb;
end $$;

-- A call that must be refused with this code, and leave every table as it was.
create function pg_temp.refused(
  p_name text, p_call text, p_actor jsonb, p_code text, p_like text default '%', p_plan jsonb default null
) returns void language plpgsql as $$
declare
  v_before jsonb := pg_temp.table_marks(); v_state text; v_msg text;
  v_sql text := pg_temp.fill(p_call, p_actor, p_plan);
begin
  begin
    perform set_config('role', 'service_role', true);
    execute v_sql;
    raise exception 'E2E: it was not refused';
  exception when others then v_state := sqlstate; v_msg := sqlerrm;
  end;
  perform pg_temp.report(p_name,
    v_state = p_code and v_msg like p_like and pg_temp.table_marks() = v_before,
    v_state || ': ' || v_msg);
end $$;

create function pg_temp.fail_write() returns trigger language plpgsql
  as $$ begin raise exception 'E2E: simulated write failure'; end $$;

-- The matrix described above. p_revoked: whether the published Brief must come
-- down. p_audit: how many staff_audit_events rows the change writes. p_expect: a
-- boolean over the changed database.
create function pg_temp.matrix(
  p_name text, p_actor text, p_call text, p_mutate text, p_revoked boolean, p_audit int, p_expect text,
  p_conflict boolean default true
) returns void language plpgsql as $$
declare
  v_plan jsonb := pg_temp.plan(p_mutate);
  v_before jsonb := pg_temp.table_marks();
  v_sql text := pg_temp.fill(p_call, pg_temp.actor(p_actor), v_plan);
  v_changed text[];
  v_result text; v_ok boolean; v_error text; v_state jsonb; t text; v_who text;
  v_audit int; v_withdrawn int; v_versions int;
  v_audit_before int; v_versions_before int;
begin
  select count(*) into v_audit_before from public.staff_audit_events;
  select count(*) into v_versions_before from public.brief_versions;

  begin
    perform set_config('role', 'service_role', true);
    execute v_sql into v_result;
    perform set_config('role', 'none', true);
    select array_agg(key order by key) into v_changed
      from jsonb_each_text(pg_temp.table_marks()) m where m.value <> v_before ->> m.key;
    select count(*) - v_audit_before into v_audit from public.staff_audit_events;
    select count(*) - v_versions_before into v_versions from public.brief_versions;
    select count(*) into v_withdrawn from public.brief_approval_events
     where application_id = pg_temp.id('app') and event = 'withdrawn' and actor_id = pg_temp.id(p_actor);
    select jsonb_build_object('approved', approved_by is not null, 'published', published) into v_state
      from public.donor_briefs where application_id = pg_temp.id('app');
    execute 'select ' || p_expect into v_ok;
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;

  perform pg_temp.report(p_name || ': saves the change', v_error = 'E2E: roll back' and v_ok, v_error);
  perform pg_temp.report(p_name || ': writes ' || p_audit || ' history event(s)', v_audit = p_audit, v_audit::text);
  perform pg_temp.report(
    p_name || case when p_revoked then ': withdraws the approval and unpublishes, once, naming who'
                   else ': leaves the approval and publication standing' end,
    case when p_revoked
      then v_withdrawn = 1 and v_state = '{"approved": false, "published": false}'
      else v_withdrawn = 0 and v_state = '{"approved": true, "published": true}' end,
    v_withdrawn || ' ' || v_state::text);
  perform pg_temp.report(p_name || ': records a version exactly when donors would read a difference',
    v_versions = case when v_plan is null then 0
      when v_plan ->> 'hash' = (select content_hash from public.brief_versions
        where application_id = pg_temp.id('app') order by version desc limit 1) then 0 else 1 end,
    v_versions::text);
  perform pg_temp.report(p_name || ': (test) rolled back', pg_temp.table_marks() = v_before);

  foreach t in array coalesce(v_changed, '{}') loop
    execute format('create trigger a_e2e_fail before insert or update or delete on %s for each row execute function pg_temp.fail_write()', t);
    v_error := null;
    begin
      perform set_config('role', 'service_role', true);
      execute v_sql;
      raise exception 'E2E: it did not fail';
    exception when others then v_error := sqlerrm;
    end;
    execute format('drop trigger a_e2e_fail on %s', t);
    perform pg_temp.report(p_name || ': nothing is saved when writing ' || t || ' fails',
      v_error = 'E2E: simulated write failure' and pg_temp.table_marks() = v_before, v_error);
  end loop;

  if p_call like '%{plan}%' then
    perform pg_temp.refused(p_name || ': refused on a record that has changed', p_call, pg_temp.actor(p_actor),
      'PT409', '%', jsonb_set(v_plan, '{inputs,organization,name}', '"E2E fixture: an earlier name"'));
    perform pg_temp.refused(p_name || ': refused without the Brief it changes', p_call, pg_temp.actor(p_actor),
      'PT409', '%', null);
  end if;
  foreach v_who in array array['donor', 'ministry', 'deactivated', 'stranger'] loop
    perform pg_temp.refused(p_name || ': refused to a ' || v_who, p_call, pg_temp.actor(v_who), 'PT403', '%', v_plan);
  end loop;
  if p_conflict then
    perform pg_temp.refused(p_name || ': refused to staff with a declared conflict', p_call,
      pg_temp.actor(case when p_actor = 'admin' then 'conflictedadmin' else 'conflicted' end), 'PT403',
      'You declared a conflict of interest%', v_plan);
  end if;
end $$;

-- 1. The fixture ----------------------------------------------------------------

do $$
declare
  who text;
  v_org uuid;
  v_app uuid;
  v_wording jsonb := '{
    "cautions": ["E2E fixture caution"], "commendations": ["E2E fixture commendation"],
    "headline": "E2E fixture headline", "include_voice_alignment": false,
    "ministry_description": "E2E fixture description", "rationale": null,
    "recommendation_level": "Recommended", "voice_alignment_statement": null
  }';
begin
  foreach who in array array['admin', 'secondadmin', 'conflictedadmin', 'author', 'reviewer', 'conflicted',
                             'deactivated', 'donor', 'ministry', 'stranger'] loop
    insert into _ids values (who, gen_random_uuid());
    insert into auth.users (id, email, aud, role)
      values (pg_temp.id(who), 'e2e-' || who || '-381@example.test', 'authenticated', 'authenticated');
  end loop;

  insert into public.organizations (legal_name, primary_focus, countries, year_founded)
    values ('E2E fixture: USA-381 Test Ministry', '{Missions}', '{Kenya}', 1999) returning id into v_org;
  insert into public.applications (organization_id, status) values (v_org, 'inquiry_submitted') returning id into v_app;
  insert into _ids values ('org', v_org), ('app', v_app);

  insert into public.profiles (id, role, display_name, organization_id, deactivated_at) values
    (pg_temp.id('admin'), 'admin', 'E2E admin', null, null),
    (pg_temp.id('secondadmin'), 'admin', 'E2E secondadmin', null, null),
    (pg_temp.id('conflictedadmin'), 'admin', 'E2E conflictedadmin', null, null),
    (pg_temp.id('author'), 'reviewer', 'E2E author', null, null),
    (pg_temp.id('reviewer'), 'reviewer', 'E2E reviewer', null, null),
    (pg_temp.id('conflicted'), 'reviewer', 'E2E conflicted', null, null),
    (pg_temp.id('deactivated'), 'reviewer', 'E2E deactivated', null, now()),
    (pg_temp.id('donor'), 'donor', null, null, null),
    (pg_temp.id('ministry'), 'ministry', null, v_org, null);

  update public.organizations set legal_name = 'E2E fixture: a draft name' where id = v_org;
  update public.organizations set legal_name = 'E2E fixture: USA-381 Test Ministry' where id = v_org;
  perform pg_temp.report('inquiry: identity details changed in a draft are not kept',
    not exists (select 1 from public.assessment_record_history where record_id = v_org));

  insert into public.inquiry_responses (application_id, submitted_at) values (v_app, now());
  insert into public.inquiry_events (application_id, kind) values (v_app, 'submitted');
  insert into public.assessment_declarations
    (application_id, role, stage, declarant_id, relationships, has_disqualifying_conflict)
    values (v_app, 'assessment_lead', 'inquiry_approval', pg_temp.id('conflicted'), 'E2E fixture: board member', true),
           (v_app, 'assessment_lead', 'inquiry_approval', pg_temp.id('conflictedadmin'), 'E2E fixture: family', true);
end $$;

-- The inquiry, before a Brief exists.
select pg_temp.refused('inquiry: approval needs a declaration',
  format('select public.inquiry_decide(%L, ''approve'', null, null, 2026, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT400', 'Complete the conflict-of-interest declaration%');
select pg_temp.refused('inquiry: declining needs a reason',
  format('select public.inquiry_decide(%L, ''decline'', '' '', null, 2026, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT400', 'Record the reason%');
select pg_temp.refused('inquiry: staff with a declared conflict cannot approve it',
  format('select public.inquiry_decide(%L, ''approve'', null, null, 2026, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('conflicted'), 'PT403', 'You declared a conflict%');
select pg_temp.refused('inquiry: staff with a declared conflict cannot decline it',
  format('select public.inquiry_decide(%L, ''decline'', ''E2E fixture reason'', null, 2026, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('conflicted'), 'PT403', 'You declared a conflict%');
select pg_temp.refused('status: the inquiry stage is not left through the status control',
  format('select public.application_set_status(%L, ''inquiry_submitted'', ''inquiry_approved'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT400', 'An inquiry leaves its stage%');

do $$
declare v_app uuid := pg_temp.id('app'); v_before jsonb := pg_temp.table_marks(); v_error text; r jsonb;
begin
  create trigger a_e2e_fail before insert on public.inquiry_events for each row execute function pg_temp.fail_write();
  begin
    perform public.inquiry_decide(v_app, 'approve', null, null, 2026, '{"relationships": "None"}', null, pg_temp.actor('admin'));
  exception when others then v_error := sqlerrm;
  end;
  drop trigger a_e2e_fail on public.inquiry_events;
  perform pg_temp.report('inquiry: nothing is saved when its history event fails, the declaration included',
    v_error = 'E2E: simulated write failure' and pg_temp.table_marks() = v_before, v_error);

  r := pg_temp.run(format(
    'select public.inquiry_decide(%L, ''approve'', ''E2E note'', null, 2026, ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'admin');
  perform pg_temp.report('inquiry: approved, with its cycle year, event and declaration',
    r ->> 'status' = 'inquiry_approved'
    and exists (select 1 from public.applications where id = v_app and status = 'inquiry_approved' and cycle_year = 2026)
    and (select count(*) from public.inquiry_events where application_id = v_app and kind = 'approved' and actor_snapshot_name = 'E2E admin') = 1
    and (select count(*) from public.assessment_declarations where application_id = v_app and stage = 'inquiry_approval' and not has_disqualifying_conflict) = 1);
end $$;
select pg_temp.refused('inquiry: it is decided once',
  format('select public.inquiry_decide(%L, ''decline'', ''E2E fixture reason'', null, 2026, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT409', '%no longer at the inquiry stage%');

-- SAVE reopens an inquiry by asking for more: what was submitted is kept when
-- the ministry changes it, and a draft it is still writing is its own.
do $$
declare v_app uuid := pg_temp.id('app'); v_org uuid := pg_temp.id('org'); v_error text; v_kept int; v_more int; v_name text; v_names int;
begin
  begin
    update public.applications set status = 'more_info_requested' where id = v_app;
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id('ministry'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
    perform set_config('role', 'authenticated', true);
    update public.inquiry_responses set lead_name = 'E2E changed', submitted_at = null where application_id = v_app;
    update public.inquiry_responses set lead_name = 'E2E changed again' where application_id = v_app;
    update public.organizations set legal_name = 'E2E fixture: renamed' where id = v_org;
    update public.organizations set website_url = website_url where id = v_org;
    perform set_config('role', 'none', true);
    select max(previous ->> 'legal_name'), count(*) into v_name, v_names
      from public.assessment_record_history where table_name = 'organizations' and record_id = v_org and application_id = v_app;
    select count(*) filter (where previous ->> 'submitted_at' is not null and previous ->> 'lead_name' is distinct from 'E2E changed'), count(*)
      into v_kept, v_more
      from public.assessment_record_history where table_name = 'inquiry_responses' and application_id = v_app;
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform pg_temp.report('inquiry: the submitted answers are kept when a reopened inquiry changes, and drafts are not',
    v_error = 'E2E: roll back' and v_kept = 1 and v_more = 1, format('%s kept %s of %s', v_error, v_kept, v_more));
  perform pg_temp.report('inquiry: the submitted identity details are kept too',
    v_names = 1 and v_name = 'E2E fixture: USA-381 Test Ministry', format('%s %s', v_names, v_name));
end $$;

-- Its evidence, score and first draft.
do $$
declare v_app uuid := pg_temp.id('app'); v_org uuid := pg_temp.id('org'); r jsonb; v uuid; v_wording jsonb;
begin
  insert into public.vetting_responses (application_id, submitted_at) values (v_app, now());
  update public.applications set status = 'vetting_submitted' where id = v_app;
  insert into public.documents (application_id, document_type, file_name, storage_path, uploaded_by) values
    (v_app, 'form_990', 'E2E 1.pdf', v_org || '/documents/form_990/1-E2E.pdf', pg_temp.id('ministry')) returning id into v;
  insert into _ids values ('doc1', v);
  insert into public.documents (application_id, document_type, file_name, storage_path, uploaded_by) values
    (v_app, 'bylaws', 'E2E 2.pdf', v_org || '/documents/bylaws/2-E2E.pdf', pg_temp.id('ministry')) returning id into v;
  insert into _ids values ('doc2', v), ('irs', gen_random_uuid()), ('web', gen_random_uuid()),
    ('irs2', gen_random_uuid()), ('web2', gen_random_uuid()), ('score', gen_random_uuid()), ('score2', gen_random_uuid());

  r := pg_temp.run(format($call$select public.assessment_record_evaluation(%L, %L, {plan}, null)$call$, v_app, jsonb_build_object(
    'checks', jsonb_build_array(
      jsonb_build_object('id', pg_temp.id('irs'), 'source', 'irs_teos', 'status', 'pass', 'summary', 'E2E', 'raw_result', '{}'::jsonb, 'checked_at', '2026-12-01T10:00:00.123Z'),
      jsonb_build_object('id', pg_temp.id('web'), 'source', 'website', 'status', 'flag', 'summary', 'E2E', 'raw_result', '{}'::jsonb, 'checked_at', '2026-12-01T10:00:01.123Z')),
    'score', jsonb_build_object('id', pg_temp.id('score'), 'calculated_at', '2026-12-01T10:00:02Z', 'total_score', 80,
      'leadership_score', 16, 'doctrine_score', 12, 'governance_score', 12, 'financial_score', 16, 'fruit_score', 16, 'external_trust_score', 8),
    'components', '[{"category": "leadership", "criterion": "E2E", "max_points": 20, "awarded_points": 16}]'::jsonb,
    'flags', '[{"severity": "medium", "category": "external", "flag_code": "E2E_FLAG", "description": "E2E fixture flag"}]'::jsonb
  )), 'admin');
  perform pg_temp.report('evaluation: recorded by the system, and the application moves on',
    r ->> 'status' = 'under_review'
    and exists (select 1 from public.staff_audit_events where action = 'evaluation_recorded' and actor_id is null and application_id = v_app));
  select id into v from public.risk_flags where application_id = v_app;
  insert into _ids values ('flag', v);

  insert into public.diligence_engagements (application_id, organization_id, kind, status)
    values (v_app, v_org, 'onsite_visit', 'scheduled') returning id into v;
  insert into _ids values ('visit', v);
  insert into public.voice_alignment_summaries (application_id, organization_id, summary, status, generated_at)
    values (v_app, v_org, '{"fixture": "E2E"}', 'aligned', '2026-12-02T10:00:00.500Z');
end $$;

create function pg_temp.save_brief(p_changes jsonb, p_actor text, p_declare boolean default false, p_at text default '2026-12-03T09:00:00.000Z')
returns jsonb language plpgsql as $$
declare
  v_now jsonb := (select app_private.brief_wording(b) from public.donor_briefs b where application_id = pg_temp.id('app'));
  v_new jsonb := coalesce(v_now, '{
    "cautions": ["E2E fixture caution"], "commendations": ["E2E fixture commendation"],
    "headline": "E2E fixture headline", "include_voice_alignment": false,
    "ministry_description": "E2E fixture description", "rationale": null,
    "recommendation_level": "Recommended", "voice_alignment_statement": null}'::jsonb) || p_changes;
begin
  return pg_temp.run(
    format('select public.brief_save(%L, %L, %L, ''e2e-fixture-381'', ''E2E fixture edit'', %L, {plan}, {actor})',
      pg_temp.id('app'), v_now, v_new, case when p_declare then '{"relationships": "None"}' end),
    p_actor,
    format('jsonb_set($1, ''{brief}'', %L)', v_new || jsonb_build_object('generated_at', p_at)));
end $$;

select pg_temp.refused('first draft: refused without a declaration', format(
  'select public.brief_save(%L, null, %L, ''e2e-fixture-381'', null, null, {plan}, {actor})', pg_temp.id('app'),
  '{"cautions": [], "commendations": [], "headline": "E2E", "include_voice_alignment": false, "ministry_description": null, "rationale": null, "recommendation_level": null, "voice_alignment_statement": null}'),
  pg_temp.actor('author'), 'PT400', 'Complete the conflict-of-interest declaration%', '{"inputs": {"brief": {"generated_at": "2026-12-03T09:00:00.000Z"}}}');

do $$
declare v_app uuid := pg_temp.id('app'); r jsonb;
begin
  r := pg_temp.save_brief('{}', 'author', true);
  perform pg_temp.report('first draft: saved with version 1, its author and the declaration',
    r ->> 'version' = '1' and (r ->> 'changed')::boolean
    and exists (select 1 from public.donor_briefs where application_id = v_app and generated_by = pg_temp.id('author')
                and generated_actor_name = 'E2E author' and approved_by is null and not published)
    and exists (select 1 from public.brief_versions where application_id = v_app and version = 1 and created_by = pg_temp.id('author'))
    and exists (select 1 from public.assessment_declarations where application_id = v_app and role = 'brief_author' and declarant_id = pg_temp.id('author')));
end $$;

-- 2. Approval --------------------------------------------------------------------

create function pg_temp.approve_call(p_basis jsonb default null) returns text language sql as $$
  select format('select public.brief_review_approve(%L, %L, ''{"relationships": "None"}'', {plan}, {actor})',
    pg_temp.id('app'), coalesce(p_basis, public.brief_approval_basis(pg_temp.id('app'))))
$$;

select pg_temp.refused('approve: the author cannot', pg_temp.approve_call(), pg_temp.actor('author'), 'PT403', 'The author of a Brief%', pg_temp.plan());
-- A Brief whose author is not on record has nobody for the approver to be
-- independent of; and an author stays its author after their account is gone.
do $$
declare v_none text; v_snapshot text;
begin
  begin
    update public.donor_briefs set generated_by = null, generated_actor_id = null where application_id = pg_temp.id('app');
    begin perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); exception when others then v_none := sqlstate || ': ' || sqlerrm; end;
    update public.donor_briefs set generated_actor_id = pg_temp.id('reviewer') where application_id = pg_temp.id('app');
    begin perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); exception when others then v_snapshot := sqlstate || ': ' || sqlerrm; end;
    raise exception 'E2E: roll back';
  exception when others then
    if sqlerrm <> 'E2E: roll back' then v_none := sqlstate || ': ' || sqlerrm; end if;
  end;
  perform pg_temp.report('approve: refused when no author is on record', v_none like 'PT403: %', v_none);
  perform pg_temp.report('approve: the author on record cannot, even without a linked account', v_snapshot like 'PT403: The author of a Brief%', v_snapshot);
end $$;
select pg_temp.refused('approve: a reviewer with a declared conflict cannot', pg_temp.approve_call(), pg_temp.actor('conflicted'), 'PT403', 'You declared a conflict%', pg_temp.plan());
select pg_temp.refused('approve: a deactivated reviewer cannot', pg_temp.approve_call(), pg_temp.actor('deactivated'), 'PT403', '%', pg_temp.plan());
select pg_temp.refused('approve: refused when the score behind it has moved', pg_temp.approve_call(public.brief_approval_basis(pg_temp.id('app')) || '{"score": 60}'),
  pg_temp.actor('reviewer'), 'PT409', 'The score or the record behind this Brief changed%', pg_temp.plan());
select pg_temp.refused('approve: refused when the Brief has moved', pg_temp.approve_call(), pg_temp.actor('reviewer'), 'PT409', 'The Brief changed%',
  jsonb_set(pg_temp.plan(), '{inputs,brief,headline}', '"E2E: what the reviewer read"'));
select pg_temp.refused('approve: needs a declaration', format('select public.brief_review_approve(%L, %L, null, {plan}, {actor})',
  pg_temp.id('app'), public.brief_approval_basis(pg_temp.id('app'))), pg_temp.actor('reviewer'), 'PT400', 'Complete the conflict%', pg_temp.plan());
select pg_temp.refused('decide: refused before the Brief is approved',
  format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('admin'), 'PT400', 'A second reviewer must approve%', pg_temp.plan());
select pg_temp.refused('publish: refused before the Brief is approved',
  format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('author'), 'PT400', 'A second reviewer must approve%', pg_temp.plan());

-- The rules at approval, each on a Brief changed for it and changed back.
create function pg_temp.approval_rule(p_name text, p_changes jsonb, p_setup text, p_like text) returns void language plpgsql as $$
declare v_state text; v_msg text; v_basis jsonb;
begin
  begin
    perform pg_temp.save_brief(p_changes, 'author');
    if p_setup is not null then execute p_setup; end if;
    begin
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      select basis into v_basis from public.brief_approval_events
       where application_id = pg_temp.id('app') and event = 'approved' order by created_at desc limit 1;
      v_state := 'approved'; v_msg := v_basis::text;
    exception when others then v_state := sqlstate; v_msg := sqlerrm;
    end;
    raise exception 'E2E: roll back';
  exception when others then
    if sqlerrm <> 'E2E: roll back' then v_state := sqlstate; v_msg := sqlerrm; end if;
  end;
  perform pg_temp.report(p_name, (v_state || ': ' || v_msg) like p_like, v_state || ': ' || v_msg);
end $$;

select pg_temp.approval_rule('approve: a level is required', '{"recommendation_level": null}', null, 'PT400: The Brief needs a recommendation level%');
select pg_temp.approval_rule('approve: a level above the score needs a justification', '{"recommendation_level": "Strongly Recommended"}',
  format('update public.diligence_engagements set status = ''completed'' where id = %L', pg_temp.id('visit')), 'PT400: This recommendation differs%');
select pg_temp.approval_rule('approve: a level below the score needs a justification', '{"recommendation_level": "Not Recommended"}', null, 'PT400: This recommendation differs%');
select pg_temp.approval_rule('approve: a justification that says nothing is not one', '{"recommendation_level": "Not Recommended", "rationale": "  Because.  "}', null, 'PT400: This recommendation differs%');
select pg_temp.approval_rule('approve: a justified departure is approved, and kept with the approval as one',
  '{"recommendation_level": "Recommended with Conditions", "rationale": "E2E fixture: the board is new and still forming."}', null,
  'approved: %"departs_from_score": true%');
select pg_temp.approval_rule('approve: Strongly Recommended needs completed time with leadership',
  '{"recommendation_level": "Strongly Recommended", "rationale": "E2E fixture: the evidence is stronger than the score."}', null,
  'PT400: Strongly Recommended needs completed time with leadership%');
select pg_temp.approval_rule('approve: a video call is not time in person',
  '{"recommendation_level": "Strongly Recommended", "rationale": "E2E fixture: the evidence is stronger than the score."}',
  format('update public.diligence_engagements set status = ''completed'', kind = ''video_call'' where id = %L', pg_temp.id('visit')),
  'PT400: Strongly Recommended needs completed time with leadership%');
select pg_temp.approval_rule('approve: a completed visit satisfies it',
  '{"recommendation_level": "Strongly Recommended", "rationale": "E2E fixture: the evidence is stronger than the score."}',
  format('update public.diligence_engagements set status = ''completed'' where id = %L', pg_temp.id('visit')), 'approved: %');
select pg_temp.approval_rule('approve: an administrator''s documented exception satisfies it, and is kept with the approval',
  '{"recommendation_level": "Strongly Recommended", "rationale": "E2E fixture: the evidence is stronger than the score."}',
  format('update public.applications set relational_diligence_exception = ''E2E fixture exception'' where id = %L', pg_temp.id('app')),
  'approved: %"in_person_exception": "E2E fixture exception"%');
select pg_temp.approval_rule('approve: any level but Not Recommended needs a justification under a hard stop', '{}',
  format('update public.scores set is_hard_stop = true where id = %L', pg_temp.id('score')), 'PT400: This recommendation differs%');
select pg_temp.approval_rule('approve: a level without a score needs a justification', '{}',
  format('update public.scores set total_score = null where id = %L', pg_temp.id('score')), 'PT400: This recommendation differs%');
select pg_temp.approval_rule('approve: a potential concern must be explained to donors', '{"cautions": ["  "]}', null, 'PT400: The external checks show a potential concern%');
select pg_temp.approval_rule('approve: Voice Alignment needs a status a reviewer confirmed',
  '{"include_voice_alignment": true, "voice_alignment_statement": "E2E fixture statement"}', null, 'PT400: The Brief includes Voice Alignment%');
select pg_temp.approval_rule('approve: a confirmation of an earlier synthesis does not count, however recent',
  '{"include_voice_alignment": true, "voice_alignment_statement": "E2E fixture statement"}',
  format('update public.voice_alignment_summaries set confirmed_status = ''aligned'', confirmed_generated_at = generated_at - interval ''1 minute'', confirmed_at = now(), confirmed_actor_id = %L where application_id = %L', pg_temp.id('admin'), pg_temp.id('app')),
  'PT400: The Brief includes Voice Alignment%');
select pg_temp.approval_rule('approve: a current confirmation counts',
  '{"include_voice_alignment": true, "voice_alignment_statement": "E2E fixture statement"}',
  format('update public.voice_alignment_summaries set confirmed_status = ''aligned'', confirmed_generated_at = generated_at, confirmed_at = now(), confirmed_actor_id = %L where application_id = %L', pg_temp.id('admin'), pg_temp.id('app')),
  'approved: %');
-- Boundaries of the founder's thresholds, as the database reads them.
select pg_temp.report('thresholds: ' || coalesce(s::text, 'no score') || ' indicates ' || coalesce(l, 'no level'),
    app_private.score_indicated_level(s) is not distinct from l)
  from (values (0, 'Not Recommended'), (54, 'Not Recommended'), (55, 'Recommended with Conditions'), (69, 'Recommended with Conditions'),
               (70, 'Recommended'), (84, 'Recommended'), (85, 'Strongly Recommended'), (100, 'Strongly Recommended'),
               (-1, null), (101, null), (null, null)) v(s, l);

-- Each failure inside an approval leaves nothing behind.
do $$
declare v_before jsonb := pg_temp.table_marks(); v_plan jsonb := pg_temp.plan(); v_call text := pg_temp.approve_call(); t text; v_error text;
begin
  foreach t in array array['assessment_declarations', 'brief_approval_events', 'donor_briefs'] loop
    execute format('create trigger a_e2e_fail before insert or update on public.%s for each row execute function pg_temp.fail_write()', t);
    begin
      perform pg_temp.run(v_call, 'reviewer'); v_error := null;
    exception when others then v_error := sqlerrm;
    end;
    execute format('drop trigger a_e2e_fail on public.%s', t);
    perform pg_temp.report('approve: nothing is saved when writing ' || t || ' fails',
      v_error = 'E2E: simulated write failure' and pg_temp.table_marks() = v_before, v_error);
  end loop;
end $$;

-- B3 and M-2: who may approve, whatever has been done to the Brief since it was
-- drafted. Each case starts from the author's draft.
create function pg_temp.case_of(p_name text, p_steps text, p_like text) returns void language plpgsql as $$
declare v_got text := 'done';
begin
  begin
    begin execute 'do $steps$ begin ' || p_steps || ' end $steps$'; exception when others then v_got := sqlstate || ': ' || sqlerrm; end;
    raise exception 'E2E: roll back';
  exception when others then if sqlerrm <> 'E2E: roll back' then v_got := sqlstate || ': ' || sqlerrm; end if;
  end;
  perform pg_temp.report(p_name, v_got like p_like, v_got);
end $$;
create function pg_temp.send_back_call() returns text language sql as $$
  select format('select public.brief_review_send_back(%L, ''E2E fixture note'', ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app'))
$$;
create function pg_temp.override_call() returns text language sql as $$
  select format('select public.assessment_override_score(%L, ''financial'', 15, ''E2E: the audit was late'', {plan}, {actor})', pg_temp.id('app'))
$$;
create function pg_temp.status_call(p_from text, p_to text) returns text language sql as $$
  select format('select public.application_set_status(%L, %L, %L, {plan}, {actor})', pg_temp.id('app'), p_from, p_to)
$$;
create function pg_temp.status_change(p_to text) returns text language sql as $$
  select format('jsonb_set($1, ''{record,application_status}'', ''"%s"'')', p_to)
$$;
create function pg_temp.conflict_call() returns text language sql as $$
  select format('select public.assessment_declare_conflict(%L, ''brief_author'', ''brief_authoring'', ''E2E: a relative joined the board'', {actor})', pg_temp.id('app'))
$$;
select pg_temp.case_of('approve: an earlier author cannot, after a colleague''s edit',
  $s$ perform pg_temp.save_brief('{"headline": "E2E: a small fix"}', 'secondadmin', true); perform pg_temp.run(pg_temp.approve_call(), 'author'); $s$, 'PT403: The author of a Brief%');
select pg_temp.case_of('send back: an earlier author cannot, after a colleague''s edit',
  $s$ perform pg_temp.save_brief('{"headline": "E2E: a small fix"}', 'secondadmin', true); perform pg_temp.run(pg_temp.send_back_call(), 'author'); $s$, 'PT403: The author of a Brief%');
select pg_temp.case_of('approve: whoever made the small edit cannot either',
  $s$ perform pg_temp.save_brief('{"headline": "E2E: a small fix"}', 'secondadmin', true); perform pg_temp.run(pg_temp.approve_call(), 'secondadmin'); $s$, 'PT403: The author of a Brief%');
select pg_temp.case_of('approve: someone who wrote none of it can',
  $s$ perform pg_temp.save_brief('{"headline": "E2E: a small fix"}', 'secondadmin', true); perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$, 'done');
select pg_temp.case_of('approve: whoever overrode the score cannot',
  $s$ perform pg_temp.run(pg_temp.override_call(), 'reviewer'); perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$, 'PT403: The reviewer who overrode this score%');
select pg_temp.case_of('approve: another reviewer can approve an overridden score',
  $s$ perform pg_temp.run(pg_temp.override_call(), 'reviewer'); perform pg_temp.run(pg_temp.approve_call(), 'secondadmin'); $s$, 'done');
select pg_temp.case_of('approve: an override of an earlier score does not count once it is scored again',
  $s$ perform pg_temp.run(pg_temp.override_call(), 'reviewer');
      insert into public.scores (application_id, total_score, calculated_at) values (pg_temp.id('app'), 80, now() + interval '1 day');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$, 'done');
select pg_temp.case_of('approve: refused while the ministry can still change its answers',
  $s$ perform pg_temp.run(pg_temp.status_call('under_review', 'more_info_requested'), 'admin', pg_temp.status_change('more_info_requested')); perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$,
  'PT400: The ministry''s Complete Application has to be in%');
select pg_temp.case_of('approve: refused once the author has declared a conflict',
  $s$ perform pg_temp.run(pg_temp.conflict_call(), 'author'); perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$, 'PT400: The author or the second reviewer of this Brief has declared a conflict%');
select pg_temp.case_of('approve: possible again once someone else has revised it',
  $s$ perform pg_temp.run(pg_temp.conflict_call(), 'author'); perform pg_temp.save_brief('{"headline": "E2E: revised"}', 'secondadmin', true); perform pg_temp.run(pg_temp.approve_call(), 'reviewer'); $s$, 'done');
select pg_temp.case_of('approve: refused when a document arrived while the reviewer was reading',
  $s$ perform set_config('e2e.basis', public.brief_approval_basis(pg_temp.id('app'))::text, true);
      insert into public.documents (application_id, document_type, file_name, storage_path) values (pg_temp.id('app'), 'budget', 'E2E 4.pdf', 'e2e/4');
      perform pg_temp.run(pg_temp.approve_call(current_setting('e2e.basis')::jsonb), 'reviewer'); $s$, 'PT409: The score or the record behind this Brief changed%');
select pg_temp.case_of('conflict: declared on an unapproved Brief, there is nothing to withdraw',
  $s$ perform pg_temp.run(pg_temp.conflict_call(), 'author');
      if exists (select 1 from public.brief_approval_events where application_id = pg_temp.id('app') and event = 'withdrawn') then raise exception 'E2E: withdrew nothing'; end if; $s$, 'done');
select pg_temp.refused('conflict: needs to say what it is', format('select public.assessment_declare_conflict(%L, ''brief_author'', ''brief_authoring'', ''  '', {actor})', pg_temp.id('app')),
  pg_temp.actor('author'), 'PT400', 'Describe the relationship%');
select pg_temp.case_of('edit: a Brief without an address is given one',
  $s$ update public.donor_briefs set slug = null where application_id = pg_temp.id('app'); perform pg_temp.save_brief('{"headline": "E2E: a small fix"}', 'author');
      if (select slug from public.donor_briefs where application_id = pg_temp.id('app')) is distinct from 'e2e-fixture-381' then raise exception 'E2E: no address'; end if; $s$, 'done');

-- A version missing at approval is recorded under the same lock, as the author's.
do $$
declare v_app uuid := pg_temp.id('app'); r jsonb; v_ok boolean;
begin
  begin
    update public.organizations set countries = '{Kenya,Uganda}' where id = pg_temp.id('org');
    r := pg_temp.run(pg_temp.approve_call(), 'reviewer');
    v_ok := r ->> 'version' = '2'
      and exists (select 1 from public.brief_versions where application_id = v_app and version = 2 and created_by = pg_temp.id('author'))
      and exists (select 1 from public.donor_briefs b join public.brief_versions v on v.id = b.approved_version_id and v.version = 2 where b.application_id = v_app);
    raise exception 'E2E: roll back';
  exception when others then if sqlerrm <> 'E2E: roll back' then v_ok := false; end if;
  end;
  perform pg_temp.report('approve: the record moved since the last version, so the version approved is recorded with it', v_ok);
end $$;

-- Sent back, then approved, decided and published.
do $$
declare v_app uuid := pg_temp.id('app'); v_error text;
begin
  perform pg_temp.run(format('select public.brief_review_send_back(%L, ''E2E: say more about the board'', ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'reviewer');
  perform pg_temp.report('send back: recorded with its reason, reviewer, declaration and version',
    exists (select 1 from public.donor_briefs where application_id = v_app and review_outcome = 'changes_requested' and approved_by is null)
    and exists (select 1 from public.brief_approval_events where application_id = v_app and event = 'changes_requested' and actor_id = pg_temp.id('reviewer') and reason like 'E2E: say more%')
    and exists (select 1 from public.assessment_declarations where application_id = v_app and stage = 'brief_send_back'));

  perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
  perform pg_temp.report('approve: names the latest version, the reviewer and what it rested on',
    exists (select 1 from public.donor_briefs b join public.brief_versions v on v.id = b.approved_version_id
             where b.application_id = v_app and b.approved_by = pg_temp.id('reviewer') and b.review_outcome = 'approved' and v.version = 1)
    and exists (select 1 from public.brief_approval_events where application_id = v_app and event = 'approved'
             and basis @> '{"score": 80, "indicated_level": "Recommended", "level": "Recommended", "departs_from_score": false, "in_person_engagements": 0}'));
end $$;
select pg_temp.refused('approve: an approved Brief is not approved again', pg_temp.approve_call(), pg_temp.actor('admin'), 'PT409', 'This Brief is already approved.', pg_temp.plan());
select pg_temp.refused('publish: refused before the decision',
  format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('author'), 'PT400', 'SAVE has not recorded a formal%', pg_temp.plan());
select pg_temp.refused('evidence: open until the decision, so there is nothing to reopen',
  format('select public.evidence_collection_set(%L, true, ''E2E fixture reason'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT400', 'Evidence collection is open until%', pg_temp.plan());
select pg_temp.refused('decide: a reviewer cannot',
  format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT403', 'Only a SAVE administrator%', pg_temp.plan());
select pg_temp.refused('decide: an administrator with a declared conflict cannot',
  format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('conflictedadmin'), 'PT403', 'You declared a conflict%', pg_temp.plan());
-- What a decision rests on, from the approved Brief (both documents on file were
-- still unread when it was approved).
create function pg_temp.decide_call() returns text language sql as $$
  select format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app'))
$$;
create function pg_temp.late_document() returns uuid language sql as $$
  insert into public.documents (application_id, document_type, file_name, storage_path) values (pg_temp.id('app'), 'audit', 'E2E late.pdf', 'e2e/late') returning id
$$;
create function pg_temp.review_late_document() returns void language plpgsql as $$
begin
  perform pg_temp.run(format('select public.assessment_review_document(%L, (select id from public.documents where application_id = %1$L and storage_path = ''e2e/late''), true, {plan}, {actor})', pg_temp.id('app')),
    'reviewer', 'jsonb_set($1, ''{record,unreviewed_documents}'', ''2'')');
end $$;
select pg_temp.case_of('decide: waits for a document added since the approval',
  $s$ perform pg_temp.late_document(); perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, 'PT400: The ministry added a document after the Brief was approved%');
select pg_temp.case_of('decide: says so even though that document also changes what the Brief says',
  $s$ perform pg_temp.late_document(); perform pg_temp.run(pg_temp.decide_call(), 'admin', 'jsonb_set($1, ''{organization,name}'', ''"E2E changed"'')'); $s$, 'PT400: The ministry added a document after the Brief was approved%');
select pg_temp.case_of('decide: goes ahead once that document has been reviewed',
  $s$ perform pg_temp.late_document(); perform pg_temp.review_late_document(); perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, 'done');
select pg_temp.case_of('decide: refused on an approval other than the one shown',
  $s$ perform pg_temp.run(replace(pg_temp.decide_call(), '{approval}', 'now() - interval ''1 hour'''), 'admin'); $s$, 'PT409: The Brief was approved again since%');
select pg_temp.case_of('decide: refused when no approval was shown',
  $s$ perform pg_temp.run(replace(pg_temp.decide_call(), '{approval}', 'null'), 'admin'); $s$, 'PT409: The Brief was approved again since%');
select pg_temp.case_of('decide: refused while the ministry can still change its answers',
  $s$ update public.applications set status = 'inquiry_approved' where id = pg_temp.id('app'); perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, 'PT400: The ministry''s Complete Application has to be in%');
select pg_temp.case_of('decide: waits for a reviewer to confirm a newer Voice Alignment synthesis the Brief includes',
  $s$ perform pg_temp.save_brief('{"include_voice_alignment": true, "voice_alignment_statement": "E2E fixture statement"}', 'author');
      perform pg_temp.run(format('select public.voice_alignment_confirm_status(%L, ''aligned'', ''2026-12-02T10:00:00.500Z'', null, {plan}, {actor})', pg_temp.id('app')), 'admin');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      update public.voice_alignment_summaries set generated_at = '2026-12-04T10:00:00Z' where application_id = pg_temp.id('app');
      perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, 'PT400: The Brief includes Voice Alignment%');
-- An approval recorded by other means than brief_review_approve is held to the
-- same rules when SAVE acts on it.
select pg_temp.case_of('decide: refused on an approval by one of the authors',
  format($s$ update public.donor_briefs set approved_by = %1$L, approved_actor_id = %1$L where application_id = pg_temp.id('app'); perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, pg_temp.id('author')), 'PT403: The author of a Brief%');
select pg_temp.case_of('decide: refused on an approval by someone who has declared a conflict',
  format($s$ update public.donor_briefs set approved_by = %1$L, approved_actor_id = %1$L where application_id = pg_temp.id('app'); perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, pg_temp.id('conflicted')), 'PT400: The author or the second reviewer%');
select pg_temp.refused('decide: refused when the record moved after the approval',
  format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('admin'), 'PT409', 'The record changed since%', jsonb_set(pg_temp.plan(), '{hash}', to_jsonb(repeat('0', 64))));

-- Ministry sessions, through row-level security. Returns what happened.
create function pg_temp.as_session(p_who text, p_aal text, p_sql text) returns text language plpgsql as $$
declare v_out text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated', 'aal', p_aal)::text, true);
    perform set_config('role', 'authenticated', true);
    execute p_sql into v_out;
    raise exception using errcode = 'E2E00', message = 'done: ' || coalesce(v_out, '');
  exception when others then return sqlstate || ' ' || sqlerrm;
  end;
end $$;
create function pg_temp.upload() returns text language sql as $$
  select pg_temp.as_session('ministry', 'aal1', format(
    'insert into public.documents (application_id, document_type, file_name, storage_path, uploaded_by, review_notes, reviewer_id)
     values (%L, ''budget'', ''E2E 3.pdf'', %L, %L, null, null) returning ''stored''',
    pg_temp.id('app'), pg_temp.id('org') || '/documents/budget/3-E2E.pdf', pg_temp.id('ministry')))
$$;
create function pg_temp.upload_file() returns text language sql as $$
  select pg_temp.as_session('ministry', 'aal1', format(
    'insert into storage.objects (bucket_id, name, owner) values (''ministry-documents'', %L, %L) returning ''stored''',
    pg_temp.id('org') || '/documents/budget/3-E2E.pdf', pg_temp.id('ministry')))
$$;
select pg_temp.report('uploads: open to the ministry before the decision', pg_temp.upload() like 'E2E00 done%' and pg_temp.upload_file() like 'E2E00 done%', pg_temp.upload() || ' / ' || pg_temp.upload_file());

do $$
declare v_app uuid := pg_temp.id('app');
begin
  perform pg_temp.run(format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'admin');
  perform pg_temp.report('decide: recorded with its version, basis, documents and declaration',
    exists (select 1 from public.applications where id = v_app and decision = 'approved' and status = 'approved' and decision_actor_name = 'E2E admin')
    and exists (select 1 from public.staff_audit_events where application_id = v_app and action = 'decision_recorded' and reason = 'E2E fixture decision'
                and details @> '{"brief_version": 1}' and jsonb_array_length(details #> '{basis,documents}') = 2 and details #>> '{basis,score}' = '80')
    and exists (select 1 from public.assessment_declarations where application_id = v_app and stage = 'formal_decision'));
end $$;
select pg_temp.report('uploads: closed to the ministry by the decision, in the table and in storage',
  pg_temp.upload() like 'PT403 %' and pg_temp.upload_file() like '42501 %', pg_temp.upload() || ' / ' || pg_temp.upload_file());
select pg_temp.refused('uploads: closed to the server too',
  format('insert into public.documents (application_id, document_type, file_name, storage_path) values (%L, ''budget'', ''E2E.pdf'', ''x'')', pg_temp.id('app')),
  '{}', 'PT403', 'Document uploads are closed%');
select pg_temp.refused('publish: whoever approved the Brief cannot publish it',
  format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('reviewer'), 'PT403', 'The reviewer who approved%', pg_temp.plan());
select pg_temp.refused('publish: refused when the Brief no longer matches its approval',
  format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('author'), 'PT409', 'The record changed since the Brief was approved%', jsonb_set(pg_temp.plan(), '{hash}', to_jsonb(repeat('0', 64))));
select pg_temp.run(format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')), 'author');
select pg_temp.report('publish: recorded with who, the version and the declaration',
  exists (select 1 from public.donor_briefs where application_id = pg_temp.id('app') and published and published_at is not null)
  and exists (select 1 from public.brief_approval_events where application_id = pg_temp.id('app') and event = 'published' and actor_id = pg_temp.id('author') and version_id is not null)
  and exists (select 1 from public.assessment_declarations where application_id = pg_temp.id('app') and stage = 'publication'));

-- 3. The matrix, from a published Brief ------------------------------------------------

select pg_temp.matrix('override', 'reviewer',
  format('select public.assessment_override_score(%L, ''financial'', 19, ''E2E: the audit was clean'', {plan}, {actor})', pg_temp.id('app')),
  null, true, 1,
  format($$exists (select 1 from public.scores where id = %1$L and financial_score = 19 and total_score = 83 and override_notes = '[financial] E2E: the audit was clean' and override_actor_name = 'E2E reviewer')
    and exists (select 1 from public.assessment_record_history where table_name = 'scores' and record_id = %1$L and previous ->> 'financial_score' = '16')
    and exists (select 1 from public.staff_audit_events where action = 'score_overridden' and reason = 'E2E: the audit was clean' and details @> '{"category": "financial", "from": 16, "to": 19, "total_from": 80, "total_to": 83, "indicated_from": "Recommended", "indicated_to": "Recommended"}')$$, pg_temp.id('score')));

select pg_temp.matrix('external check edit', 'reviewer',
  format('select public.assessment_save_check(%L, %L, {plan}, {actor})', pg_temp.id('app'),
    jsonb_build_object('id', pg_temp.id('web'), 'source', 'website', 'status', 'pass', 'summary', 'E2E: seen by a reviewer', 'note', 'E2E: the site was updated', 'checked_at', '2026-12-04T08:00:00.000Z')),
  format('jsonb_set($1, ''{checks}'', jsonb_build_array(%L::jsonb, ($1 #> ''{checks,1}'')))',
    jsonb_build_object('id', pg_temp.id('web'), 'source', 'website', 'status', 'pass', 'checked_at', '2026-12-04T08:00:00.000Z', 'recorded_by_reviewer', true, 'raw_status', null)),
  true, 1,
  format($$exists (select 1 from public.external_checks where id = %1$L and status = 'pass' and checked_actor_name = 'E2E reviewer' and raw_result #>> '{reviewer_override,note}' = 'E2E: the site was updated')
    and exists (select 1 from public.assessment_record_history where table_name = 'external_checks' and record_id = %1$L and previous ->> 'status' = 'flag')
    and exists (select 1 from public.brief_versions where application_id = %2$L and version = 2 and created_by = %3$L)$$, pg_temp.id('web'), pg_temp.id('app'), pg_temp.id('reviewer')));

select pg_temp.matrix('external check added', 'reviewer',
  format('select public.assessment_save_check(%L, %L, {plan}, {actor})', pg_temp.id('app'),
    jsonb_build_object('id', pg_temp.id('web2'), 'source', 'references', 'status', 'pass', 'summary', 'E2E', 'checked_at', '2026-12-04T08:00:00.000Z')),
  format('jsonb_set($1, ''{checks}'', jsonb_build_array(%L::jsonb) || ($1 -> ''checks''))',
    jsonb_build_object('id', pg_temp.id('web2'), 'source', 'references', 'status', 'pass', 'checked_at', '2026-12-04T08:00:00.000Z', 'recorded_by_reviewer', true, 'raw_status', null)),
  true, 1, format('exists (select 1 from public.external_checks where id = %L)', pg_temp.id('web2')));

select pg_temp.matrix('risk flag resolved', 'reviewer',
  format('select public.assessment_resolve_flag(%L, %L, ''E2E: explained by the ministry'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('flag')),
  'jsonb_set($1, ''{record,open_flags}'', ''0'')', true, 1,
  format('exists (select 1 from public.risk_flags where id = %L and resolved and resolved_actor_name = ''E2E reviewer'')', pg_temp.id('flag')));

select pg_temp.matrix('evaluation run', 'reviewer',
  format('select public.assessment_record_evaluation(%L, %L, {plan}, {actor})', pg_temp.id('app'), jsonb_build_object(
    'replaces', jsonb_build_array(pg_temp.id('irs')),
    'checks', jsonb_build_array(jsonb_build_object('id', pg_temp.id('irs2'), 'source', 'irs_teos', 'status', 'pass', 'summary', 'E2E', 'raw_result', '{}'::jsonb, 'checked_at', '2026-12-05T10:00:00.123Z')),
    'score', jsonb_build_object('id', pg_temp.id('score2'), 'calculated_at', '2026-12-05T10:00:02Z', 'total_score', 40, 'is_hard_stop', true, 'hard_stop_reason', 'E2E',
      'leadership_score', 8, 'doctrine_score', 6, 'governance_score', 6, 'financial_score', 8, 'fruit_score', 8, 'external_trust_score', 4),
    'flags', '[{"severity": "medium", "category": "external", "flag_code": "E2E_FLAG", "description": "again"}, {"severity": "hard_stop", "category": "external", "flag_code": "E2E_STOP", "description": "E2E"}]'::jsonb,
    'incomplete', '["website"]'::jsonb)),
  format('jsonb_set(jsonb_set(jsonb_set($1, ''{checks}'', jsonb_build_array(%L::jsonb, $1 #> ''{checks,0}'')), ''{record,scores}'', ''2''), ''{record,open_flags}'', ''2'')',
    jsonb_build_object('id', pg_temp.id('irs2'), 'source', 'irs_teos', 'status', 'pass', 'checked_at', '2026-12-05T10:00:00.123Z', 'recorded_by_reviewer', false, 'raw_status', null)),
  true, 1,
  format($$(select status from public.applications where id = %1$L) = 'approved'
    and (select count(*) from public.risk_flags where application_id = %1$L) = 2
    and exists (select 1 from public.external_checks where id = %2$L)
    and not exists (select 1 from public.external_checks where id = %3$L)
    and exists (select 1 from public.assessment_record_history where operation = 'removed' and record_id = %3$L)
    and exists (select 1 from public.staff_audit_events where action = 'evaluation_recorded' and actor_name = 'E2E reviewer' and details @> '{"total_from": 80, "total_to": 40, "incomplete": ["website"]}')$$,
    pg_temp.id('app'), pg_temp.id('web'), pg_temp.id('irs')));

select pg_temp.matrix('document reviewed, one still unread', 'reviewer',
  format('select public.assessment_review_document(%L, %L, true, {plan}, {actor})', pg_temp.id('app'), pg_temp.id('doc1')),
  'jsonb_set($1, ''{record,unreviewed_documents}'', ''1'')', false, 1,
  format('exists (select 1 from public.documents where id = %L and reviewed and reviewer_actor_name = ''E2E reviewer'')', pg_temp.id('doc1')));

select pg_temp.matrix('first reviewer note', 'reviewer',
  format('select public.assessment_add_note(%L, ''Governance'', ''E2E fixture note'', false, {plan}, {actor})', pg_temp.id('app')),
  'jsonb_set($1, ''{record,notes}'', ''1'')', true, 0,
  format('exists (select 1 from public.reviewer_notes where application_id = %L and is_internal and reviewer_actor_name = ''E2E reviewer'')', pg_temp.id('app')));

select pg_temp.matrix('visit completed', 'reviewer',
  format('select public.assessment_save_engagement(%L, %L, ''{"status": "completed", "occurred_on": "2026-12-01"}'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('visit')),
  null, true, 1,
  format($$exists (select 1 from public.diligence_engagements where id = %L and status = 'completed' and kind = 'onsite_visit')
    and exists (select 1 from public.staff_audit_events where action = 'engagement_updated' and details @> '{"status_from": "scheduled", "status_to": "completed", "changed": ["status"]}')$$, pg_temp.id('visit')));

select pg_temp.matrix('visit rescheduled', 'reviewer',
  format('select public.assessment_save_engagement(%L, %L, ''{"occurred_on": "2027-01-15", "location": "E2E", "private_notes": "E2E"}'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('visit')),
  null, false, 1, format('exists (select 1 from public.diligence_engagements where id = %L and occurred_on = ''2027-01-15'')', pg_temp.id('visit')));

update public.diligence_engagements set status = 'completed' where id = pg_temp.id('visit');
select pg_temp.matrix('visit account changed: ' || f, 'reviewer',
  format('select public.assessment_save_engagement(%L, %L, ''{"%s": "E2E: what was seen"}'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('visit'), f),
  null, true, 1, format('exists (select 1 from public.diligence_engagements where id = %L and %I = ''E2E: what was seen'')', pg_temp.id('visit'), f))
  from unnest(array['narrative', 'leadership_character_observations', 'culture_observations', 'org_health_observations']) f;
select pg_temp.matrix('completed visit, private notes only', 'reviewer',
  format('select public.assessment_save_engagement(%L, %L, ''{"private_notes": "E2E", "location": "E2E"}'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('visit')),
  null, false, 1, format('exists (select 1 from public.diligence_engagements where id = %L and private_notes = ''E2E'')', pg_temp.id('visit')));

select pg_temp.matrix('completed meeting added', 'reviewer',
  format('select public.assessment_save_engagement(%L, null, ''{"kind": "shared_meal", "status": "completed", "visibility": "internal_only", "save_participants": [], "ministry_participants": [], "strengths": ["E2E"], "concerns": [], "follow_ups": []}'', {plan}, {actor})', pg_temp.id('app')),
  null, true, 1, format('exists (select 1 from public.diligence_engagements where application_id = %L and organization_id = %L and kind = ''shared_meal'' and created_actor_name = ''E2E reviewer'')', pg_temp.id('app'), pg_temp.id('org')));

select pg_temp.matrix('exception recorded', 'admin',
  format('select public.assessment_set_relational_exception(%L, null, ''E2E: the team is overseas'', null, {plan}, {actor})', pg_temp.id('app')),
  null, true, 1, format('(select relational_diligence_exception from public.applications where id = %L) = ''E2E: the team is overseas''', pg_temp.id('app')));

select pg_temp.matrix('Voice Alignment status confirmed', 'reviewer',
  format('select public.voice_alignment_confirm_status(%L, ''partially_aligned'', ''2026-12-02T10:00:00.500Z'', ''E2E: two responses disagree'', {plan}, {actor})', pg_temp.id('app')),
  null, true, 1,
  format($$exists (select 1 from public.voice_alignment_summaries where application_id = %L and status = 'aligned' and confirmed_status = 'partially_aligned' and confirmed_generated_at = generated_at and confirmed_actor_name = 'E2E reviewer')
    and exists (select 1 from public.staff_audit_events where action = 'voice_alignment_status_confirmed' and details @> '{"suggested": "aligned", "to": "partially_aligned"}')$$, pg_temp.id('app')));

select pg_temp.matrix('evidence reopened', 'reviewer',
  format('select public.evidence_collection_set(%L, true, ''E2E: a corrected budget is needed'', {plan}, {actor})', pg_temp.id('app')),
  null, true, 1,
  format($$exists (select 1 from public.applications where id = %1$L and evidence_reopened_at is not null and decision = 'approved')
    and exists (select 1 from public.staff_audit_events where action = 'evidence_reopened' and reason = 'E2E: a corrected budget is needed' and actor_name = 'E2E reviewer' and details ->> 'approved_version_id' is not null)
    and (select count(*) from public.documents where application_id = %1$L) = 2$$, pg_temp.id('app')));

select pg_temp.matrix('material change reported', 'reviewer',
  format('select public.assessment_report_material_change(%L, ''E2E: the treasurer resigned'', {plan}, {actor})', pg_temp.id('app')),
  null, true, 1,
  format($$exists (select 1 from public.applications where id = %1$L and evidence_reopened_at is not null and decision = 'approved' and decision_date is not null)
    and exists (select 1 from public.staff_audit_events where action = 'material_change_reported' and reason = 'E2E: the treasurer resigned' and actor_name = 'E2E reviewer'
                and details ->> 'approved_version_id' is not null and details @> '{"was_published": true, "decision": "approved"}')
    and exists (select 1 from public.brief_approval_events where application_id = %1$L and event = 'withdrawn' and version_id is not null and reason like 'a material change was reported: E2E%%')$$, pg_temp.id('app')));
select pg_temp.refused('material change: needs a reason',
  format('select public.assessment_report_material_change(%L, ''short'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT400', 'A material change needs a written reason%', pg_temp.plan());

-- What donors see lasts twelve months and ninety days from the decision, and
-- only a reassessment starts it again (M-5).
create function pg_temp.publish_call() returns text language sql as $$
  select format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app'))
$$;
create function pg_temp.take_down_and_age(p_age interval) returns void language plpgsql as $$
begin
  perform pg_temp.run(format('select public.brief_set_published(%L, false, null, null, null, null, {actor})', pg_temp.id('app')), 'author');
  update public.applications set decision_date = now() - p_age where id = pg_temp.id('app');
end $$;
select pg_temp.case_of('publish: refused once the assessment is out of date',
  $s$ perform pg_temp.take_down_and_age('12 months 91 days'); perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'PT400: This assessment is out of date%');
select pg_temp.case_of('publish: allowed while the assessment is due for review',
  $s$ perform pg_temp.take_down_and_age('12 months 60 days'); perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'done');
select pg_temp.case_of('material change: with nothing approved there is nothing to withdraw',
  $s$ perform pg_temp.run(format('select public.assessment_report_material_change(%L, ''E2E: the treasurer resigned'', {plan}, {actor})', pg_temp.id('app')), 'reviewer');
      perform pg_temp.run(format('select public.assessment_report_material_change(%L, ''E2E: the treasurer resigned'', {plan}, {actor})', pg_temp.id('app')), 'reviewer'); $s$, 'PT409: This Brief has no approval to withdraw%');
select pg_temp.case_of('material change: not published again until a second reviewer approves it again',
  $s$ perform pg_temp.run(format('select public.assessment_report_material_change(%L, ''E2E: the treasurer resigned'', {plan}, {actor})', pg_temp.id('app')), 'reviewer');
      perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'PT400: A second reviewer must approve%');
select pg_temp.case_of('material change: reassessed, approved and decided again, it is published again',
  $s$ perform pg_temp.run(format('select public.assessment_report_material_change(%L, ''E2E: the treasurer resigned'', {plan}, {actor})', pg_temp.id('app')), 'reviewer');
      update public.applications set decision_date = decision_date - interval '14 months 60 days' where id = pg_temp.id('app');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      perform pg_temp.run(pg_temp.decide_call(), 'admin');
      perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'done');

select pg_temp.refused('new decision: refused on the approval the last one already rested on', pg_temp.decide_call(),
  pg_temp.actor('admin'), 'PT400', 'SAVE has already decided on this approval%', pg_temp.plan());
-- Time passes: every now() in this test is the same moment, so the approval
-- becomes newer than the decision by moving the decision back.
update public.applications set decision_date = decision_date - interval '1 day' where id = pg_temp.id('app');

select pg_temp.matrix('new decision', 'admin',
  format('select public.assessment_decide(%L, ''approved'', ''E2E: a second decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  null, false, 1,
  format($$exists (select 1 from public.applications where id = %L and decision = 'approved' and decision_notes = 'E2E: a second decision')
    and exists (select 1 from public.staff_audit_events where action = 'decision_recorded' and details #>> '{previous,decision}' = 'approved' and details #>> '{previous,notes}' = 'E2E fixture decision')$$, pg_temp.id('app')));

select pg_temp.case_of('decide: a completed assessment that is Not Recommended is published',
  $s$ update public.applications set decision_date = decision_date - interval '1 day' where id = pg_temp.id('app');
      perform pg_temp.save_brief('{"recommendation_level": "Not Recommended", "rationale": "E2E fixture: the board resigned after the score was calculated, and nobody oversees the accounts."}', 'author');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      perform pg_temp.run(pg_temp.decide_call(), 'admin');
      perform pg_temp.run(pg_temp.publish_call(), 'author');
      if not exists (select 1 from app_private.briefs_in_force()) then raise exception 'E2E: donors cannot read it'; end if; $s$, 'done');

-- A declined application is not a completed assessment: nothing is published
-- about it, and its reasons, its approval and the earlier decision are kept.
-- Who may decline one, and how, is in decline-with-two-people.test.sql.
select pg_temp.refused('declined: not by one administrator, whatever Brief is approved',
  format('select public.assessment_decide(%L, ''declined'', ''E2E: the ministry withdrew its accounts'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('admin'), 'PT400', 'Declining an application takes two people%', pg_temp.plan());
create function pg_temp.reopen_call() returns text language sql as $$
  select format('select public.evidence_collection_set(%L, true, ''E2E: the accounts arrived'', {plan}, {actor})', pg_temp.id('app'))
$$;
create function pg_temp.decline() returns void language plpgsql as $$
declare v uuid;
begin
  v := (pg_temp.run(format('select public.assessment_propose_decline(%L, ''E2E: the ministry withdrew its accounts'', ''{"relationships": "None"}'', {actor})', pg_temp.id('app')), 'reviewer') ->> 'proposal_id')::uuid;
  perform pg_temp.run(format('select public.assessment_approve_decline(%L, %L, ''{"relationships": "None"}'', {actor})', pg_temp.id('app'), v), 'admin');
end $$;
select pg_temp.case_of('declined: a completed assessment is reopened first', 'perform pg_temp.decline();', 'PT400: SAVE has already recorded its decision%');
select pg_temp.case_of('declined after publication: the Brief is down, and everything it rested on is kept',
  $s$ perform pg_temp.run(pg_temp.reopen_call(), 'admin');
      perform pg_temp.decline();
      if not exists (select 1 from public.applications where id = pg_temp.id('app') and decision = 'declined' and status = 'declined' and decision_notes = 'E2E: the ministry withdrew its accounts')
         or not exists (select 1 from public.staff_audit_events where action = 'decision_recorded' and reason = 'E2E: the ministry withdrew its accounts'
                         and details #>> '{previous,decision}' = 'approved' and details #>> '{previous,notes}' = 'E2E fixture decision')
         or not exists (select 1 from public.donor_briefs b join public.brief_versions v on v.brief_id = b.id where b.application_id = pg_temp.id('app') and not b.published)
         or exists (select 1 from app_private.briefs_in_force() f join public.donor_briefs d using (slug) where d.application_id = pg_temp.id('app')) then raise exception 'E2E: not as it should be'; end if; $s$, 'done');
select pg_temp.case_of('declined: cannot be published by writing to the table either',
  $s$ perform pg_temp.run(pg_temp.reopen_call(), 'admin'); perform pg_temp.decline(); update public.donor_briefs set published = true where application_id = pg_temp.id('app'); $s$, 'PT400: SAVE declined this application%');
select pg_temp.case_of('declined: reopening and approving again is not enough to publish',
  $s$ perform pg_temp.run(pg_temp.reopen_call(), 'admin'); perform pg_temp.decline();
      perform pg_temp.run(pg_temp.reopen_call(), 'admin');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'PT400: SAVE declined this application%');
select pg_temp.case_of('declined: reassessed, approved again and completed, it can be published',
  $s$ perform pg_temp.run(pg_temp.reopen_call(), 'admin'); perform pg_temp.decline();
      perform pg_temp.run(pg_temp.reopen_call(), 'admin');
      update public.applications set decision_date = decision_date - interval '1 day' where id = pg_temp.id('app');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      perform pg_temp.run(pg_temp.decide_call(), 'admin');
      perform pg_temp.run(pg_temp.publish_call(), 'author'); $s$, 'done');
select pg_temp.case_of('declined: an assessment is not completed while a decline is proposed',
  $s$ perform pg_temp.run(pg_temp.reopen_call(), 'admin');
      update public.applications set decision_date = decision_date - interval '1 day' where id = pg_temp.id('app');
      perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
      perform pg_temp.run(format('select public.assessment_propose_decline(%L, ''E2E fixture reasons'', ''{"relationships": "None"}'', {actor})', pg_temp.id('app')), 'reviewer');
      perform pg_temp.run(pg_temp.decide_call(), 'admin'); $s$, 'PT409: A decline is proposed%');

select pg_temp.matrix('status moved', 'reviewer',
  format('select public.application_set_status(%L, ''approved'', ''under_review'', {plan}, {actor})', pg_temp.id('app')),
  'jsonb_set($1, ''{record,application_status}'', ''"under_review"'')', false, 1,
  format($$(select status from public.applications where id = %L) = 'under_review' and exists (select 1 from public.staff_audit_events where action = 'status_changed' and details = '{"from": "approved", "to": "under_review"}')$$, pg_temp.id('app')));

-- The ministry could change its answers again, so an approval given on them goes.
select pg_temp.matrix('application sent back to the ministry', 'reviewer',
  format('select public.application_set_status(%L, ''approved'', ''more_info_requested'', {plan}, {actor})', pg_temp.id('app')),
  'jsonb_set($1, ''{record,application_status}'', ''"more_info_requested"'')', true, 1,
  format($$(select status from public.applications where id = %L) = 'more_info_requested'$$, pg_temp.id('app')));

-- A conflict declared by someone who worked on it, and by someone who did not.
select pg_temp.matrix('conflict declared by the author', 'author',
  format('select public.assessment_declare_conflict(%L, ''brief_author'', ''brief_authoring'', ''E2E: a relative joined the board'', {actor})', pg_temp.id('app')),
  null, true, 0,
  format('(select has_disqualifying_conflict and relationships = ''E2E: a relative joined the board'' and brief_version_id is not null from public.assessment_declarations where application_id = %L and declarant_id = %L order by declared_at desc, has_disqualifying_conflict desc limit 1)', pg_temp.id('app'), pg_temp.id('author')), false);
select pg_temp.matrix('conflict declared by the second reviewer', 'reviewer',
  format('select public.assessment_declare_conflict(%L, ''second_reviewer'', ''brief_approval'', ''E2E: a new client'', {actor})', pg_temp.id('app')),
  null, true, 0, format('exists (select 1 from public.assessment_declarations where application_id = %L and declarant_id = %L and has_disqualifying_conflict)', pg_temp.id('app'), pg_temp.id('reviewer')), false);
-- Someone who only read it and handed it on took no part in it.
do $$ begin
  perform pg_temp.run(format('select public.application_assign_reviewer(%L, %L, {actor})', pg_temp.id('app'), pg_temp.id('reviewer')), 'secondadmin');
  perform pg_temp.run(format('select public.staff_record_access(%L, ''document_opened'', ''{}'', {actor})', pg_temp.id('app')), 'secondadmin');
end $$;
select pg_temp.matrix('conflict declared by someone who took no part', 'secondadmin',
  format('select public.assessment_declare_conflict(%L, ''assessment_lead'', ''publication'', ''E2E: a donor to it'', {actor})', pg_temp.id('app')),
  null, false, 0, format('exists (select 1 from public.assessment_declarations where application_id = %L and declarant_id = %L and has_disqualifying_conflict)', pg_temp.id('app'), pg_temp.id('secondadmin')), false);

select pg_temp.matrix('reviewer assigned', 'reviewer',
  format('select public.application_assign_reviewer(%L, %L, {actor})', pg_temp.id('app'), pg_temp.id('author')),
  null, false, 1, format('(select assigned_reviewer_id from public.organizations where id = %L) = %L', pg_temp.id('org'), pg_temp.id('author')), false);

select pg_temp.matrix('document opened', 'reviewer',
  format('select public.staff_record_access(%L, ''document_opened'', ''{"file_name": "E2E"}'', {actor})', pg_temp.id('app')),
  null, false, 1, 'exists (select 1 from public.staff_audit_events where action = ''document_opened'' and actor_name = ''E2E reviewer'')', false);

select pg_temp.matrix('preview link created', 'admin',
  format('select public.preview_link_create(%L, {actor})', jsonb_build_object('token_hash', repeat('a', 64), 'scope', 'donor', 'organization_id', pg_temp.id('org'), 'label', 'E2E', 'expires_at', now() + interval '1 day')),
  null, false, 1, 'exists (select 1 from public.staff_audit_events where action = ''preview_link_created'' and subject_label = ''E2E'' and not details ? ''token_hash'')', false);

-- Each kind of work counts as taking part, wherever it is kept.
do $$
declare v_app uuid := pg_temp.id('app'); v_who uuid := pg_temp.id('secondadmin'); v_sql text; r jsonb; v_ok boolean; v_error text;
begin
  foreach v_sql in array array[
    'insert into public.reviewer_notes (application_id, note, reviewer_actor_id) values (%L, ''E2E'', %L)',
    'insert into public.inquiry_events (application_id, kind, actor_snapshot_id) values (%L, ''more_info_requested'', %L)',
    'insert into public.voice_alignment_requests (application_id, organization_id, request_type, respondent_name, respondent_email, invited_actor_id) select id, organization_id, ''internal'', ''E2E'', ''e2e@example.test'', %2$L from public.applications where id = %1$L',
    'insert into public.roadmap_items (application_id, organization_id, title, created_actor_id) select id, organization_id, ''E2E'', %2$L from public.applications where id = %1$L'
  ] loop
    v_ok := null;
    begin
      execute format(v_sql, v_app, v_who);
      r := pg_temp.run(format('select public.assessment_declare_conflict(%L, ''assessment_lead'', ''publication'', ''E2E'', {actor})', v_app), 'secondadmin');
      v_ok := (r ->> 'revoked')::boolean;
      raise exception 'E2E: roll back';
    exception when others then v_error := sqlerrm;
    end;
    perform pg_temp.report('conflict: work kept in ' || split_part(v_sql, ' ', 3) || ' counts', v_ok, v_error);
  end loop;

  begin
    delete from public.vetting_responses where application_id = v_app;
    perform pg_temp.run(format('select public.assessment_decide(%L, ''approved'', ''E2E fixture decision'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'admin');
    v_error := 'decided';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('decide: refused without a submitted Complete Application, whatever the status', v_error like '%Complete Application has to be in%', v_error);
end $$;

-- An application back at the inquiry stage by other means than the functions.
do $$
declare v_app uuid := pg_temp.id('app'); r jsonb; v_ok boolean; v_error text;
begin
  begin
    update public.applications set status = 'inquiry_submitted' where id = v_app;
    r := pg_temp.run(format('select public.inquiry_decide(%L, ''request_more_info'', ''E2E: the EIN looks wrong'', ''E2E'', null, null, {plan}, {actor})', v_app),
      'admin', 'jsonb_set($1, ''{record,application_status}'', ''"more_info_requested"'')');
    v_ok := (r ->> 'revoked')::boolean and (r ->> 'was_published')::boolean
      and exists (select 1 from public.donor_briefs where application_id = v_app and not published and approved_by is null);
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('inquiry: asking the ministry for more withdraws an approval too', v_ok, v_error);
end $$;

-- 4. Individual rules ------------------------------------------------------------------

-- The author's edit of a published Brief.
do $$
declare r jsonb; v_app uuid := pg_temp.id('app'); v_ok boolean; v_error text;
begin
  begin
    r := pg_temp.save_brief('{}', 'reviewer');
    v_ok := not (r ->> 'changed')::boolean and not (r ->> 'revoked')::boolean
      and exists (select 1 from public.donor_briefs where application_id = v_app and published and generated_by = pg_temp.id('author'));
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('edit: saving without a change keeps the author, approval and publication', v_ok, v_error);

  begin
    r := pg_temp.save_brief('{"headline": "E2E edited headline"}', 'author', false, '2026-12-06T09:00:00.000Z');
    v_ok := (r ->> 'revoked')::boolean and (r ->> 'was_published')::boolean and r ->> 'version' = '2'
      and exists (select 1 from public.donor_briefs where application_id = v_app and headline = 'E2E edited headline' and not published and approved_by is null and approved_version_id is null)
      and (select count(*) from public.brief_approval_events where application_id = v_app and event = 'withdrawn') = 1;
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('edit: withdraws, unpublishes and records the version in one step', v_ok, v_error);

  begin
    perform pg_temp.save_brief('{"headline": "E2E other hands"}', 'secondadmin', true, '2026-12-06T09:00:00.000Z');
    v_ok := exists (select 1 from public.donor_briefs where application_id = v_app and generated_by = pg_temp.id('secondadmin') and generated_actor_name = 'E2E secondadmin');
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('edit: whoever changes the wording becomes its author', v_ok, v_error);
end $$;
select pg_temp.refused('edit: refused when a colleague saved something else first',
  format('select public.brief_save(%L, %L, %L, null, null, null, {plan}, {actor})', pg_temp.id('app'),
    (select app_private.brief_wording(b) || '{"headline": "E2E: what the author opened"}' from public.donor_briefs b where application_id = pg_temp.id('app')),
    (select app_private.brief_wording(b) || '{"headline": "E2E mine"}' from public.donor_briefs b where application_id = pg_temp.id('app'))),
  pg_temp.actor('author'), 'PT409', 'The Brief changed while you were editing it%', pg_temp.plan());
select pg_temp.refused('edit: approval and publication cannot be set through it',
  format('select public.brief_save(%L, null, ''{"published": true}'', null, null, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('author'), 'P0001', 'A Brief is saved with exactly its wording fields.', pg_temp.plan());
select pg_temp.refused('edit: refused to staff with a declared conflict',
  format('select public.brief_save(%L, null, (select app_private.brief_wording(b) from public.donor_briefs b where application_id = %1$L), null, null, null, {plan}, {actor})', pg_temp.id('app')),
  pg_temp.actor('conflicted'), 'PT403', 'You declared a conflict%', pg_temp.plan());
select pg_temp.refused('a level outside the four is refused by the table itself',
  format('update public.donor_briefs set recommendation_level = ''Exemplary'' where application_id = %L', pg_temp.id('app')), '{}', '23514');
select pg_temp.refused('one Brief for each application', format(
  'insert into public.donor_briefs (application_id, slug) values (%L, ''e2e-second'')', pg_temp.id('app')), '{}', '23505');

-- Taking a Brief down is always possible, and is on record.
do $$
declare v_app uuid := pg_temp.id('app'); v_ok boolean; v_error text;
begin
  begin
    perform pg_temp.run(format('select public.brief_set_published(%L, false, null, ''E2E: under discussion'', null, null, {actor})', v_app), 'conflicted');
    v_ok := exists (select 1 from public.donor_briefs where application_id = v_app and not published and approved_by is not null)
      and exists (select 1 from public.brief_approval_events where application_id = v_app and event = 'unpublished' and reason = 'E2E: under discussion' and actor_id = pg_temp.id('conflicted'));
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('unpublish: takes it down with a record, and keeps the approval', v_ok, v_error);
end $$;

-- Overrides.
select pg_temp.refused('override: ' || n, format('select public.assessment_override_score(%L, %L, %s, %L, {plan}, {actor})', pg_temp.id('app'), c, s, r),
    pg_temp.actor('reviewer'), 'PT400', '%', pg_temp.plan())
  from (values ('above the category maximum', 'external', '11', 'E2E fixture reason'), ('below zero', 'external', '-1', 'E2E fixture reason'),
    ('no score given', 'external', 'null', 'E2E fixture reason'), ('unknown category', 'total', '5', 'E2E fixture reason'),
    ('no reason', 'external', '5', null), ('a reason that is only spaces', 'external', '5', '                  '), ('a one-word reason', 'external', '5', 'because')) v(n, c, s, r);
select pg_temp.refused('override: the table itself refuses one without a reason',
  format('update public.scores set override_by = %L, override_notes = ''[financial] x'' where id = %L', pg_temp.id('admin'), pg_temp.id('score')), '{}', '23514');

-- An evaluation never replaces what a reviewer recorded.
do $$
declare v_app uuid := pg_temp.id('app'); v_error text; v_code text;
begin
  begin
    update public.external_checks set checked_by = pg_temp.id('reviewer') where id = pg_temp.id('irs');
    begin
      perform pg_temp.run(format('select public.assessment_record_evaluation(%L, %L, {plan}, null)', v_app,
        jsonb_build_object('replaces', jsonb_build_array(pg_temp.id('irs')), 'score', jsonb_build_object('id', gen_random_uuid(), 'calculated_at', now(), 'total_score', 1))), 'admin');
    exception when others then v_code := sqlstate; v_error := sqlerrm;
    end;
    raise exception 'E2E: roll back';
  exception when others then null;
  end;
  perform pg_temp.report('evaluation: a check a reviewer recorded is never replaced', v_code = 'PT409', v_error);
end $$;

-- The other refusals.
select pg_temp.refused('decision: needs a reason', format('select public.assessment_decide(%L, ''approved'', ''short'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('admin'), 'PT400', 'A decision needs a written reason%', pg_temp.plan());
select pg_temp.refused('evidence: reopening needs a reason', format('select public.evidence_collection_set(%L, true, ''short'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT400', 'Reopening evidence collection needs a written reason%', pg_temp.plan());
select pg_temp.refused('evidence: closing what is closed', format('select public.evidence_collection_set(%L, false, ''E2E fixture reason'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT409', '%already closed%', pg_temp.plan());
select pg_temp.refused('risk flag: resolving needs a reason', format('select public.assessment_resolve_flag(%L, %L, ''ok'', {plan}, {actor})', pg_temp.id('app'), pg_temp.id('flag')), pg_temp.actor('reviewer'), 'PT400', 'Resolving a risk flag needs%', pg_temp.plan());
select pg_temp.refused('exception: a reviewer cannot record one', format('select public.assessment_set_relational_exception(%L, null, ''E2E: the team is overseas'', null, {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT403', 'Only a SAVE administrator%', pg_temp.plan());
select pg_temp.refused('exception: refused when it changed since the page was opened', format('select public.assessment_set_relational_exception(%L, ''E2E: an earlier exception'', ''E2E: the team is overseas'', null, {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('admin'), 'PT409', 'The exception changed%', pg_temp.plan());
select pg_temp.refused('Voice Alignment: a different status needs a reason', format('select public.voice_alignment_confirm_status(%L, ''misaligned'', ''2026-12-02T10:00:00.500Z'', null, {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT400', '%needs a written reason%', pg_temp.plan());
select pg_temp.refused('Voice Alignment: refused on an older synthesis', format('select public.voice_alignment_confirm_status(%L, ''aligned'', ''2026-12-01T10:00:00.000Z'', null, {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('reviewer'), 'PT409', 'The Voice Alignment synthesis changed%', pg_temp.plan());
select pg_temp.refused('status: a decision is not a status', format('select public.application_set_status(%L, ''approved'', ''declined'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('admin'), 'PT400', 'Approving or declining%', pg_temp.plan());
select pg_temp.refused('status: refused when it moved since the page was opened', format('select public.application_set_status(%L, ''under_review'', ''vetting_submitted'', {plan}, {actor})', pg_temp.id('app')), pg_temp.actor('admin'), 'PT409', 'The status changed%', pg_temp.plan());
-- Applications approved before inquiry events were kept have none.
do $$
declare v_app uuid; v_from text; v_got text;
begin
  foreach v_from in array array['vetting_submitted', 'draft', 'inquiry_rejected'] loop
    v_got := 'moved';
    begin
      insert into public.applications (organization_id, status) values (pg_temp.id('org'), v_from) returning id into v_app;
      begin perform public.application_set_status(v_app, v_from, 'under_review', null, pg_temp.actor('admin'));
      exception when others then v_got := sqlstate; end;
      raise exception 'E2E: roll back';
    exception when others then if sqlerrm <> 'E2E: roll back' then v_got := sqlerrm; end if;
    end;
    perform pg_temp.report('status: without inquiry events, from ' || v_from || case when v_from = 'vetting_submitted' then ' it can move on' else ' it cannot' end,
      v_got = case when v_from = 'vetting_submitted' then 'moved' else 'PT400' end, v_got);
  end loop;
end $$;
select pg_temp.case_of('assignment: someone who declared a conflict can hand the assessment on',
  format($s$ perform pg_temp.run('select public.application_assign_reviewer(''%s'', ''%s'', {actor})', 'conflicted'); $s$, pg_temp.id('app'), pg_temp.id('author')), 'done');
select pg_temp.refused('assignment: ' || w, format('select public.application_assign_reviewer(%L, %L, {actor})', pg_temp.id('app'), pg_temp.id(w)), pg_temp.actor('admin'), 'PT400')
  from unnest(array['deactivated', 'donor', 'ministry', 'conflicted']) w;
select pg_temp.refused('access log: nothing else can be written through it', format('select public.staff_record_access(%L, ''decision_recorded'', ''{}'', {actor})', pg_temp.id('app')), pg_temp.actor('admin'), 'P0001', 'Unknown access event.');
select pg_temp.refused('preview link: a reviewer cannot create one', format('select public.preview_link_create(%L, {actor})', jsonb_build_object('token_hash', repeat('b', 64), 'scope', 'donor', 'organization_id', pg_temp.id('org'), 'expires_at', now() + interval '1 day')), pg_temp.actor('reviewer'), 'PT403');

-- Reopened: the ministry may upload again, nothing is published, and closing or
-- deciding closes it.
do $$
declare v_app uuid := pg_temp.id('app'); v_open text; v_file text; v_closed text; v_publish text; v_decided boolean; v_error text;
begin
  begin
    perform pg_temp.run(format('select public.evidence_collection_set(%L, true, ''E2E: a corrected budget is needed'', {plan}, {actor})', v_app), 'reviewer');
    v_open := pg_temp.upload(); v_file := pg_temp.upload_file();
    perform pg_temp.run(pg_temp.approve_call(), 'reviewer');
    begin
      perform pg_temp.run(format('select public.brief_set_published(%L, true, {approval}, null, ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'author');
    exception when others then v_publish := sqlstate || ' ' || sqlerrm;
    end;
    perform pg_temp.run(format('select public.assessment_decide(%L, ''approved'', ''E2E: decided again'', {approval}, ''{"relationships": "None"}'', {plan}, {actor})', v_app), 'admin');
    v_closed := pg_temp.upload();
    v_decided := exists (select 1 from public.applications where id = v_app and evidence_reopened_at is null);
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('reopened: the ministry can upload again', v_open like 'E2E00 done%' and v_file like 'E2E00 done%', v_open || ' / ' || v_file);
  perform pg_temp.report('reopened: nothing can be published meanwhile', v_publish like 'PT400 Evidence collection is open%', v_publish);
  perform pg_temp.report('reopened: a new decision closes uploads again', v_closed like 'PT403 %' and v_decided, v_closed || ' ' || v_error);
end $$;

-- Documents are evidence: only their review may change.
select pg_temp.refused('documents: cannot be deleted', format('delete from public.documents where id = %L', pg_temp.id('doc1')), '{}', '42501');
select pg_temp.refused('documents: cannot be replaced', format('update public.documents set storage_path = ''x'' where id = %L', pg_temp.id('doc1')), '{}', '42501');
select pg_temp.refused('documents: cannot be emptied', 'truncate public.documents cascade', '{}', '42501');

-- 5. History cannot be rewritten -------------------------------------------------------

update public.scores set hard_stop_reason = 'E2E fixture: a change, so there is a record to keep' where id = pg_temp.id('score');
select pg_temp.refused('history: ' || t || ' refuses ' || split_part(q, ' ', 1), replace(q, '{t}', 'public.' || t), '{}', '42501')
  from unnest(array['staff_audit_events', 'assessment_record_history', 'brief_versions', 'brief_approval_events', 'assessment_declarations', 'inquiry_events']) t,
       unnest(array['delete from {t}', 'truncate {t} cascade']) q;
select pg_temp.refused('history: staff_audit_events refuses update', 'update public.staff_audit_events set reason = ''E2E rewritten''', '{}', '42501');
select pg_temp.refused('history: inquiry_events refuses update', 'update public.inquiry_events set staff_note = ''E2E rewritten''', '{}', '42501');

-- 6. Staff accounts --------------------------------------------------------------------

create function pg_temp.account(p_change text, p_who text, p_role text default null, p_reason text default 'E2E fixture reason') returns text language sql as $$
  select format('select public.staff_account_change(%L, %L, %L, ''E2E New Person'', ''e2e-new@example.test'', %L, {actor})', p_change, pg_temp.id(p_who), p_role, p_reason)
$$;
select pg_temp.matrix('staff invited', 'admin', pg_temp.account('staff_invited', 'stranger', 'reviewer', null), null, false, 1,
  format('exists (select 1 from public.profiles where id = %L and role = ''reviewer'' and display_name = ''E2E New Person'' and invited_by = %L and invited_at is not null) and exists (select 1 from public.staff_audit_events where action = ''staff_invited'' and subject_label = ''E2E New Person'' and details = ''{"role": "reviewer"}'')', pg_temp.id('stranger'), pg_temp.id('admin')), false);
insert into auth.sessions (id, user_id)
  select gen_random_uuid(), pg_temp.id(who) from unnest(array['reviewer', 'reviewer', 'author']) who;
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at)
  select gen_random_uuid(), pg_temp.id(who), who || n, 'totp', 'verified', now(), now()
    from unnest(array['reviewer', 'reviewer', 'author']) with ordinality u(who, n);
-- Each person's sessions and authenticators.
create function pg_temp.sign_ins() returns text language sql as $$
  select string_agg(format('%s %s %s', who,
           (select count(*) from auth.sessions where user_id = pg_temp.id(who)),
           (select count(*) from auth.mfa_factors where user_id = pg_temp.id(who))), ', ' order by who)
    from unnest(array['reviewer', 'author']) who
$$;
select pg_temp.matrix('role changed, and signed out everywhere', 'admin', pg_temp.account('staff_role_changed', 'reviewer', 'admin'), null, false, 1,
  format('pg_temp.sign_ins() = ''author 1 1, reviewer 0 2'' and (select role from public.profiles where id = %L) = ''admin'' and exists (select 1 from public.staff_audit_events where action = ''staff_role_changed'' and details = ''{"from": "reviewer", "to": "admin"}'' and reason = ''E2E fixture reason'')', pg_temp.id('reviewer')), false);
select pg_temp.matrix('staff deactivated, and signed out everywhere', 'admin', pg_temp.account('staff_deactivated', 'reviewer'), null, false, 1,
  format('pg_temp.sign_ins() = ''author 1 1, reviewer 0 2'' and (select deactivated_at is not null from public.profiles where id = %L)', pg_temp.id('reviewer')), false);
select pg_temp.matrix('staff reactivated', 'admin', pg_temp.account('staff_reactivated', 'deactivated'), null, false, 1,
  format('(select deactivated_at is null from public.profiles where id = %L)', pg_temp.id('deactivated')), false);
select pg_temp.refused('accounts: ' || n, pg_temp.account(c, w, r, y), pg_temp.actor(a), k)
  from (values
    ('a reviewer cannot invite', 'staff_invited', 'stranger', 'reviewer', null, 'reviewer', 'PT403'),
    ('a reviewer cannot promote themselves', 'staff_role_changed', 'reviewer', 'admin', 'E2E fixture reason', 'reviewer', 'PT403'),
    ('an administrator cannot change their own role', 'staff_role_changed', 'admin', 'reviewer', 'E2E fixture reason', 'admin', 'PT403'),
    ('an administrator cannot deactivate themselves', 'staff_deactivated', 'admin', null, 'E2E fixture reason', 'admin', 'PT403'),
    ('an administrator cannot reset their own authenticator', 'staff_mfa_reset_requested', 'admin', null, 'E2E fixture reason', 'admin', 'PT403'),
    ('a ministry account cannot become staff', 'staff_invited', 'ministry', 'admin', null, 'admin', 'PT409'),
    ('a ministry role cannot be changed here', 'staff_role_changed', 'ministry', 'admin', 'E2E fixture reason', 'admin', 'PT404'),
    ('staff cannot be given another kind of role', 'staff_role_changed', 'reviewer', 'donor', 'E2E fixture reason', 'admin', 'PT400'),
    ('a role change needs a reason', 'staff_role_changed', 'reviewer', 'admin', null, 'admin', 'PT400'),
    ('a deactivation needs a reason', 'staff_deactivated', 'reviewer', null, null, 'admin', 'PT400'),
    ('a reset nobody asked for', 'staff_mfa_reset', 'reviewer', null, null, 'admin', 'PT400')
  ) v(n, c, w, r, y, a, k);

-- Every active staff account needs a name. One from before that rule is asked
-- for it at sign-in.
select pg_temp.case_of('accounts: ' || c || ' waits for a name on file',
  format($s$ alter table public.profiles drop constraint profiles_active_staff_need_display_name; update public.profiles set display_name = null where id = pg_temp.id('%s'); perform pg_temp.run(pg_temp.account('%s', '%s', 'admin'), 'admin'); $s$, w, c, w), 'PT400: This account has no name on file yet%')
  from (values ('staff_role_changed', 'reviewer'), ('staff_reactivated', 'deactivated')) v(c, w);

do $$
declare v_own text; v_ok boolean; v_again text; v_late text; v_error text; v_asked text; v_reset text;
begin
  begin
    perform pg_temp.run(pg_temp.account('staff_mfa_reset_requested', 'reviewer', null, 'E2E: called on the number on file'), 'admin');
    v_asked := pg_temp.sign_ins();
    begin perform pg_temp.run(pg_temp.account('staff_mfa_reset', 'reviewer'), 'admin'); exception when others then v_own := sqlstate; end;
    perform pg_temp.run(pg_temp.account('staff_mfa_reset', 'reviewer'), 'secondadmin');
    v_reset := pg_temp.sign_ins();
    v_ok := exists (select 1 from public.staff_audit_events where action = 'staff_mfa_reset' and actor_name = 'E2E secondadmin'
      and details @> '{"requested_by": "E2E admin", "authenticators_removed": 2}');
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('authenticator reset: whoever asked cannot also confirm it', v_own = 'PT403', v_own);
  perform pg_temp.report('authenticator reset: a second administrator confirms it, and both are on record', v_ok, v_error);
  perform pg_temp.report('authenticator reset: removes that person''s authenticators and sessions, and only when confirmed',
    v_asked = 'author 1 1, reviewer 2 2' and v_reset = 'author 1 1, reviewer 0 0', v_asked || ' / ' || v_reset);

  begin
    insert into public.staff_audit_events (occurred_at, action, actor_id, actor_name, subject_id, reason)
      values (now() - interval '25 hours', 'staff_mfa_reset_requested', pg_temp.id('admin'), 'E2E admin', pg_temp.id('reviewer'), 'E2E: asked yesterday');
    begin perform pg_temp.run(pg_temp.account('staff_mfa_reset', 'reviewer'), 'secondadmin'); exception when others then v_late := sqlstate; end;
    insert into public.staff_audit_events (occurred_at, action, actor_id, actor_name, subject_id, reason)
      values (now() - interval '2 hours', 'staff_mfa_reset_requested', pg_temp.id('admin'), 'E2E admin', pg_temp.id('reviewer'), 'E2E: asked today');
    perform pg_temp.run(pg_temp.account('staff_mfa_reset', 'reviewer'), 'secondadmin');
    begin perform pg_temp.run(pg_temp.account('staff_mfa_reset', 'reviewer'), 'secondadmin'); exception when others then v_again := sqlstate; end;
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('authenticator reset: a request expires after a day', v_late = 'PT400', v_late);
  perform pg_temp.report('authenticator reset: a request is used once', v_again = 'PT400', coalesce(v_again, v_error));

  begin
    update public.profiles set deactivated_at = now() where id = pg_temp.id('secondadmin');
    begin perform pg_temp.run(pg_temp.account('staff_deactivated', 'admin'), 'secondadmin'); exception when others then v_own := sqlstate; end;
    raise exception 'E2E: roll back';
  exception when others then null;
  end;
  perform pg_temp.report('accounts: someone who is no longer an administrator cannot remove another', v_own = 'PT403', v_own);

  begin
    perform pg_temp.run('select public.staff_record_own_security(''staff_confidentiality_acknowledged'', ''2026-12'', ''E2E Ignored'', {actor})', 'reviewer');
    v_ok := exists (select 1 from public.profiles where id = pg_temp.id('reviewer') and confidentiality_acknowledged_at is not null and confidentiality_version = '2026-12' and display_name = 'E2E reviewer')
      and exists (select 1 from public.staff_audit_events where action = 'staff_confidentiality_acknowledged' and subject_id = pg_temp.id('reviewer'));
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('confidentiality: the acknowledgement is recorded with its version', v_ok, v_error);
end $$;

-- 7. Who can read the history, and staff sessions ------------------------------------------

-- The row rules by themselves, whatever the grants.
grant select on public.staff_audit_events, public.assessment_record_history, public.scores, public.assessment_declarations to authenticated;

do $$
declare n text; c text;
begin
  insert into public.staff_audit_events (action, actor_id, subject_id, reason) values ('staff_deactivated', pg_temp.id('admin'), pg_temp.id('deactivated'), 'E2E fixture reason');
  foreach n in array array['staff_audit_events', 'assessment_record_history', 'scores', 'assessment_declarations'] loop
    c := format('select count(*) > 0 from public.%I', n);
    perform pg_temp.report(n || ': a reviewer reads it after two-step sign-in', pg_temp.as_session('reviewer', 'aal2', c) = 'E2E00 done: true', pg_temp.as_session('reviewer', 'aal2', c));
    perform pg_temp.report(n || ': a reviewer''s password alone reads nothing', pg_temp.as_session('reviewer', 'aal1', c) in ('E2E00 done: false'), pg_temp.as_session('reviewer', 'aal1', c));
    perform pg_temp.report(n || ': an administrator''s password alone reads nothing', pg_temp.as_session('admin', 'aal1', c) in ('E2E00 done: false'));
    perform pg_temp.report(n || ': a ministry reads nothing', pg_temp.as_session('ministry', 'aal2', c) = 'E2E00 done: false');
    perform pg_temp.report(n || ': a donor reads nothing', pg_temp.as_session('donor', 'aal2', c) = 'E2E00 done: false');
    perform pg_temp.report(n || ': a deactivated reviewer reads nothing', pg_temp.as_session('deactivated', 'aal2', c) = 'E2E00 done: false');
  end loop;
  c := format('select count(*) from public.staff_audit_events where application_id is null and subject_id = %L', pg_temp.id('deactivated'));
  perform pg_temp.report('account history: administrators read it', pg_temp.as_session('admin', 'aal2', c) = 'E2E00 done: 1', pg_temp.as_session('admin', 'aal2', c));
  perform pg_temp.report('account history: reviewers do not', pg_temp.as_session('reviewer', 'aal2', c) = 'E2E00 done: 0');
  perform pg_temp.report('staff can read their own profile before two-step sign-in, to be asked for it',
    pg_temp.as_session('reviewer', 'aal1', 'select string_agg(role, '','') from public.profiles') = 'E2E00 done: reviewer', pg_temp.as_session('reviewer', 'aal1', 'select string_agg(role, '','') from public.profiles'));
  perform pg_temp.report('ministries and donors are not asked for a second step',
    pg_temp.as_session('ministry', 'aal1', 'select count(*) from public.applications') = 'E2E00 done: 1'
    and pg_temp.as_session('donor', 'aal1', 'select app_private.current_profile_role()') = 'E2E00 done: donor');
  foreach n in array array['staff_audit_events', 'assessment_record_history'] loop
    perform pg_temp.report(n || ': a session cannot write it', pg_temp.as_session('admin', 'aal2', format('insert into public.%I default values', n)) like '42501 permission denied%');
  end loop;
end $$;

-- 8. The functions themselves -----------------------------------------------------------------

insert into _results (check_name, ok, detail)
select 'functions: only the server can call them (' || count(*) || ')',
       count(*) = 30 and bool_and(not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
         and has_function_privilege('service_role', p.oid, 'execute')), count(*)::text
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'brief_document_inputs', 'brief_approval_basis', 'brief_save', 'brief_review_approve', 'brief_review_send_back', 'brief_set_published',
    'brief_withdraw_approval', 'assessment_declare_conflict', 'assessment_decide', 'evidence_collection_set', 'assessment_override_score', 'assessment_save_check', 'assessment_resolve_flag',
    'assessment_record_evaluation', 'assessment_review_document', 'assessment_add_note', 'assessment_save_engagement',
    'assessment_set_relational_exception', 'voice_alignment_confirm_status', 'inquiry_decide', 'application_set_status',
    'application_assign_reviewer', 'staff_record_access', 'preview_link_create', 'preview_link_revoke', 'staff_account_change',
    'staff_record_own_security', 'voice_alignment_record_summary', 'brief_approve', 'assessment_report_material_change');
insert into _results (check_name, ok, detail)
select 'functions: only the server can end a person''s sign-ins', count(*) = 2 and bool_and(p.prosecdef and p.proconfig @> array['search_path=""']
         and not has_function_privilege('anon', p.oid, 'execute') and not has_function_privilege('authenticated', p.oid, 'execute')
         and has_function_privilege('service_role', p.oid, 'execute')), count(*)::text
  from pg_proc p where p.pronamespace = 'app_private'::regnamespace and p.proname in ('end_sessions', 'remove_authenticators');
insert into _results (check_name, ok, detail)
select 'functions: run as the caller, with an empty search path', bool_and(not p.prosecdef and p.proconfig @> array['search_path=""']),
       string_agg(p.proname, ', ') filter (where p.prosecdef or not coalesce(p.proconfig @> array['search_path=""'], false))
  from pg_proc p where p.pronamespace in ('public'::regnamespace, 'app_private'::regnamespace)
   and p.proname in ('brief_save', 'brief_review_approve', 'brief_review_send_back', 'brief_set_published', 'assessment_declare_conflict', 'assessment_decide', 'evidence_collection_set', 'assessment_report_material_change',
     'assessment_override_score', 'assessment_save_check', 'assessment_resolve_flag', 'assessment_record_evaluation', 'assessment_review_document',
     'assessment_add_note', 'assessment_save_engagement', 'assessment_set_relational_exception', 'voice_alignment_confirm_status', 'inquiry_decide',
     'application_set_status', 'application_assign_reviewer', 'staff_account_change', 'staff_record_own_security', 'settle_brief', 'record_brief_version', 'lock_assessment',
     'withdraw_approval', 'require_standing_approval', 'check_independence', 'require_not_author');

\o
\pset tuples_only on
\pset format unaligned
select 'FAIL ' || check_name || coalesce(' [' || detail || ']', '') from _results where not ok order by n;
select case when bool_and(ok) then 'ALL PASS' else count(*) filter (where not ok) || ' FAILED' end || ' (' || count(*) || ' checks)' from _results;
do $$ begin if exists (select 1 from _results where not ok) then raise exception 'assessment-integrity: some checks failed'; end if; end $$;

rollback;
