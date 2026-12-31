-- Database test: who can read a SAVE Brief, how much of it, and for how long
-- (USA-385: M-12, M-5).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/donor-access-and-validity.test.sql
--
-- Every read acts as a real session does: the anon or authenticated role, with
-- that person's claims. How a Brief comes to be published, and is withdrawn, is
-- covered by assessment-integrity.test.sql.

\o /dev/null
begin;

create temp table _results (n serial, check_name text, ok boolean, detail text);
create temp table _ids (name text primary key, id uuid not null default gen_random_uuid());

create function pg_temp.id(p_name text) returns uuid language sql stable
  as $$ select id from _ids where name = p_name $$;
create function pg_temp.report(p_name text, p_ok boolean, p_detail text default null)
returns void language sql as $$
  insert into _results (check_name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail)
$$;

create function pg_temp.read_as(p_who text, p_sql text) returns text language plpgsql as $$
declare v text;
begin
  begin
    if p_who = 'visitor' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('role', 'anon', true);
    else
      perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated', 'aal', 'aal1')::text, true);
      perform set_config('role', 'authenticated', true);
    end if;
    execute p_sql into v;
    raise exception using errcode = 'E2E00', message = coalesce(v, 'null');
  exception
    when sqlstate 'E2E00' then return sqlerrm;
    when others then return sqlstate || ' ' || sqlerrm;
  end;
end $$;

-- 1. The dates ------------------------------------------------------------------

-- The same table as lib/validity.test.ts: the page and the database agree.
insert into _results (check_name, ok, detail)
select format('validity: decided %s, read %s', decided, today),
       (v.assessed_on::text, v.next_review_on::text, v.withdrawn_on::text, v.status)
         is not distinct from (assessed, next_review, withdrawn, expected),
       v::text
  from (values
    ('2027-01-10T15:00:00Z', '2027-01-10', '2027-01-10', '2028-01-10', '2028-04-09', 'current'),
    ('2027-01-10T15:00:00Z', '2028-01-09', '2027-01-10', '2028-01-10', '2028-04-09', 'current'),
    ('2027-01-10T15:00:00Z', '2028-01-10', '2027-01-10', '2028-01-10', '2028-04-09', 'review_due'),
    ('2027-01-10T15:00:00Z', '2028-04-08', '2027-01-10', '2028-01-10', '2028-04-09', 'review_due'),
    ('2027-01-10T15:00:00Z', '2028-04-09', '2027-01-10', '2028-01-10', '2028-04-09', 'expired'),
    ('2028-02-29T00:00:00Z', '2029-02-27', '2028-02-29', '2029-02-28', '2029-05-29', 'current'),
    ('2028-02-29T00:00:00Z', '2029-02-28', '2028-02-29', '2029-02-28', '2029-05-29', 'review_due'),
    ('2027-06-30T23:59:59Z', '2028-06-30', '2027-06-30', '2028-06-30', '2028-09-28', 'review_due'),
    ('2027-06-30T23:30:00-05:00', '2028-06-30', '2027-07-01', '2028-07-01', '2028-09-29', 'current')
  ) t(decided, today, assessed, next_review, withdrawn, expected),
  lateral app_private.assessment_validity(decided::timestamptz, today::date) v;
select pg_temp.report('validity: none without a decision',
  (app_private.assessment_validity(null, '2028-01-10')).status is null);

-- 2. The fixture: one published Brief ------------------------------------------

-- Whatever else this local database has published is out of the library.
update public.organizations set library_visible = false;
insert into _ids (name) select unnest(array[
  'org','app','brief','version','other_version','ministry','donor','closed_donor','reviewer','admin','closed_reviewer','no_profile']);
insert into auth.users (id, instance_id, aud, role, email)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e2e-385-' || name || '@example.test'
  from _ids where name in ('ministry','donor','closed_donor','reviewer','admin','closed_reviewer','no_profile');
insert into public.organizations (id, legal_name, library_visible) values (pg_temp.id('org'), 'E2E Fixture Ministry', true);
insert into public.profiles (id, role, organization_id, display_name, deactivated_at) values
  (pg_temp.id('ministry'), 'ministry', pg_temp.id('org'), null, null),
  (pg_temp.id('donor'), 'donor', null, null, null),
  (pg_temp.id('closed_donor'), 'donor', null, null, now()),
  (pg_temp.id('reviewer'), 'reviewer', null, 'E2E reviewer', null),
  (pg_temp.id('admin'), 'admin', null, 'E2E admin', null),
  (pg_temp.id('closed_reviewer'), 'reviewer', null, 'E2E closed', now());
insert into public.applications (id, organization_id, status, decision, decision_date)
  values (pg_temp.id('app'), pg_temp.id('org'), 'approved', 'approved', now());
insert into public.donor_briefs (id, application_id, slug, headline)
  values (pg_temp.id('brief'), pg_temp.id('app'), 'e2e-fixture-385', 'E2E unapproved wording');
insert into public.brief_versions (id, brief_id, application_id, version, content_hash, content) values
  (pg_temp.id('version'), pg_temp.id('brief'), pg_temp.id('app'), 1, repeat('a', 64), '{
    "schemaVersion": 1, "about": "E2E about", "assessedOn": "E2E drafting month",
    "organization": {"name": "E2E Fixture Ministry", "location": "Kenya", "founded": 1999, "focus": ["Missions"]},
    "headline": "E2E headline", "summary": "E2E summary",
    "recommendation": {"level": "Recommended", "rationale": "E2E rationale"},
    "commendations": ["E2E commendation"],
    "cautions": ["E2E first caution", "E2E withheld caution two", "E2E withheld caution three"],
    "voiceAlignment": "E2E withheld Voice Alignment statement",
    "externalChecks": {"asOf": "E2E withheld month", "rows": [
      {"label": "IRS", "result": "Verified", "sentence": "E2E withheld sentence"},
      {"label": "Charity Navigator", "result": "Not performed", "sentence": "E2E withheld sentence"},
      {"label": "Website", "result": "Potential concern", "sentence": "E2E withheld sentence"}]},
    "diligence": [{"done": false, "label": "E2E withheld checklist"}],
    "someLaterField": "E2E withheld later field"}'),
  (pg_temp.id('other_version'), pg_temp.id('brief'), pg_temp.id('app'), 2, repeat('b', 64),
   '{"organization": {"name": "E2E a later draft"}, "cautions": []}');
update public.donor_briefs set published = true, published_at = now(), approved_by = pg_temp.id('reviewer'),
  approved_at = now(), review_outcome = 'approved', approved_version_id = pg_temp.id('version')
 where id = pg_temp.id('brief');

create function pg_temp.summary(p_who text default 'visitor') returns text language sql as $$
  select pg_temp.read_as(p_who, 'select public.brief_public_summary(''e2e-fixture-385'')')
$$;
create function pg_temp.full(p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, 'select public.brief_full(''e2e-fixture-385'')')
$$;
create function pg_temp.library(p_who text) returns text language sql as $$
  select pg_temp.read_as(p_who, 'select public.brief_library()')
$$;

-- 3. What a visitor reads ---------------------------------------------------------

select pg_temp.report('summary: exactly the approved public fields, and nothing else',
  pg_temp.summary()::jsonb = jsonb_build_object(
    'slug', 'e2e-fixture-385',
    'validity', jsonb_build_object('assessedOn', (now() at time zone 'utc')::date,
      'nextReviewOn', ((now() at time zone 'utc')::date + interval '12 months')::date, 'status', 'current'),
    'organization', '{"name": "E2E Fixture Ministry", "location": "Kenya", "founded": 1999, "focus": ["Missions"]}'::jsonb,
    'headline', 'E2E headline', 'summary', 'E2E summary',
    'recommendation', '{"level": "Recommended", "rationale": "E2E rationale"}'::jsonb,
    'commendations', '["E2E commendation"]'::jsonb,
    'cautions', '{"count": 3, "first": "E2E first caution"}'::jsonb,
    'includesVoiceAlignment', true,
    'checksRun', '["IRS", "Website"]'::jsonb,
    'about', 'E2E about'), pg_temp.summary());
select pg_temp.report('summary: nothing withheld is in it', pg_temp.summary() !~* 'withheld|unapproved|draft|Potential|Verified');
select pg_temp.report('summary: the same for ' || who, pg_temp.summary(who) = pg_temp.summary(), pg_temp.summary(who))
  from unnest(array['ministry', 'donor', 'no_profile']) who;
select pg_temp.report('summary: an unknown address finds nothing',
  pg_temp.read_as('visitor', 'select public.brief_public_summary(''e2e-nothing'')') = 'null'
  and pg_temp.read_as('visitor', 'select public.brief_public_summary(null)') = 'null');

-- 4. Who reads the full Brief ------------------------------------------------------

select pg_temp.report('full: ' || who || ' reads the approved version, whole',
  (pg_temp.full(who)::jsonb -> 'document') = (select content from public.brief_versions where id = pg_temp.id('version'))
  and pg_temp.full(who)::jsonb ->> 'contentHash' = repeat('a', 64)
  and pg_temp.full(who)::jsonb #>> '{validity,status}' = 'current'
  and pg_temp.library(who)::jsonb = jsonb_build_array(pg_temp.full(who)::jsonb), pg_temp.full(who))
  from unnest(array['donor', 'reviewer', 'admin']) who;
select pg_temp.report('full: refused to ' || who, pg_temp.full(who) like code and pg_temp.library(who) like code, pg_temp.full(who))
  from (values ('visitor', '42501 permission denied%'), ('ministry', 'PT403 The full SAVE Brief%'),
               ('closed_donor', 'PT403 %'), ('closed_reviewer', 'PT403 %'), ('no_profile', 'PT403 %')) t(who, code);
select pg_temp.report('helpers: ' || who || ' cannot call ' || f, pg_temp.read_as(who, 'select ' || f) like '42501 permission denied%',
    pg_temp.read_as(who, 'select ' || f))
  from unnest(array['visitor', 'donor']) who,
       unnest(array['count(*) from app_private.briefs_in_force()', 'app_private.require_brief_reader()',
                    'public.assessment_report_material_change(null, null, null, null)']) f;
select pg_temp.report('tables: a donor still reads none of them', pg_temp.read_as('donor', 'select count(*) from public.' || t) like '42501 permission denied%')
  from unnest(array['donor_briefs', 'brief_versions']) t;

do $$
declare v_out text;
begin
  update public.organizations set library_visible = false where id = pg_temp.id('org');
  v_out := pg_temp.library('donor');
  perform pg_temp.report('library: only what staff listed, while its address still works',
    v_out = '[]' and pg_temp.full('donor') <> 'null' and pg_temp.summary() <> 'null', v_out);
  update public.organizations set library_visible = true where id = pg_temp.id('org');
end $$;

-- 5. A Brief that is not in force exists for nobody ------------------------------------

do $$
declare
  c record; v_error text; v_seen text;
begin
  for c in select * from (values
    ('unpublished', 'update public.donor_briefs set published = false'),
    ('without an approver', 'update public.donor_briefs set approved_by = null'),
    ('without an approved version', 'update public.donor_briefs set approved_version_id = null'),
    ('sent back', 'update public.donor_briefs set review_outcome = ''changes_requested'', review_note = ''E2E note'''),
    ('never decided', 'update public.applications set decision = null, decision_date = null'),
    ('without a decision date', 'update public.applications set decision_date = null'),
    ('under assessment again', 'update public.applications set evidence_reopened_at = now()'),
    ('out of date', 'update public.applications set decision_date = now() - interval ''12 months'' - interval ''91 days''')
  ) t(name, change) loop
    begin
      execute c.change || case when c.change like '%donor_briefs%' then format(' where id = %L', pg_temp.id('brief'))
                               else format(' where id = %L', pg_temp.id('app')) end;
      v_seen := concat_ws(' ', pg_temp.summary(), pg_temp.full('donor'), pg_temp.full('admin'), pg_temp.library('donor'));
      raise exception 'E2E: roll back';
    exception when others then v_error := sqlerrm;
    end;
    perform pg_temp.report('not in force: ' || c.name || ', nobody reads it', v_error = 'E2E: roll back' and v_seen = 'null null null []', v_error || ' ' || v_seen);
  end loop;

  begin
    update public.applications set decision_date = now() - interval '12 months' - interval '30 days' where id = pg_temp.id('app');
    v_seen := concat_ws(' ', pg_temp.summary()::jsonb #>> '{validity,status}', pg_temp.full('donor')::jsonb #>> '{validity,status}',
      pg_temp.library('donor')::jsonb #>> '{0,validity,status}');
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm;
  end;
  perform pg_temp.report('due for review: still read, and marked so everywhere', v_seen = 'review_due review_due review_due', v_seen);
end $$;

-- 6. The functions themselves -----------------------------------------------------------

insert into _results (check_name, ok, detail)
select 'functions: run as their owner, with an empty search path (' || p.proname || ')',
       p.prosecdef and p.proconfig @> array['search_path=""'] and has_function_privilege('authenticated', p.oid, 'execute')
         and has_function_privilege('anon', p.oid, 'execute') = (p.proname = 'brief_public_summary'), null
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('brief_public_summary', 'brief_full', 'brief_library');

\o
\pset tuples_only on
\pset format unaligned
select 'FAIL ' || check_name || coalesce(' [' || detail || ']', '') from _results where not ok order by n;
select case when bool_and(ok) then 'ALL PASS' else count(*) filter (where not ok) || ' FAILED' end || ' (' || count(*) || ' checks)' from _results;
do $$ begin if exists (select 1 from _results where not ok) then raise exception 'donor-access-and-validity: some checks failed'; end if; end $$;

rollback;
