-- Database test: a signed-in session reaches only what the app needs, and a
-- disclosed risk is always explained (USA-381).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/ministry-confidentiality.test.sql
--
-- Every check acts as a real session does: the authenticated or anon role,
-- with that person's claims, through the grants and row rules.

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

-- What happens when this person runs this statement. Nothing is kept.
create function pg_temp.as_session(p_who text, p_sql text, p_aal text default 'aal2')
returns text language plpgsql as $$
declare v text; n bigint; v_out text;
begin
  begin
    if p_who = 'anon' then
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      perform set_config('role', 'anon', true);
    elsif p_who = 'server' then
      perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
      perform set_config('role', 'service_role', true);
    else
      perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(p_who), 'role', 'authenticated', 'aal', p_aal)::text, true);
      perform set_config('role', 'authenticated', true);
    end if;
    if p_sql ilike 'select%' or p_sql ilike '% returning %' then
      execute p_sql into v;
      v_out := 'read: ' || coalesce(v, 'null');
    else
      execute p_sql;
      get diagnostics n = row_count;
      v_out := 'wrote: ' || n;
    end if;
    raise exception using errcode = 'E2E00', message = v_out;
  exception
    when sqlstate 'E2E00' then return sqlerrm;
    when others then return sqlstate || ' ' || sqlerrm;
  end;
end $$;

create function pg_temp.expect(p_name text, p_got text, p_like text) returns void language sql as $$
  select pg_temp.report(p_name, p_got like p_like, p_got)
$$;

-- 1. The fixture: a fully assessed fictional ministry, and another one ------------

insert into _ids (name) select unnest(array[
  'org','other_org','app','other_app','ministry','other_ministry','donor','reviewer','admin','doc','brief','score']);
insert into auth.users (id, instance_id, aud, role, email)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e2e-conf-' || name || '@example.test'
  from _ids where name in ('ministry','other_ministry','donor','reviewer','admin');

insert into public.organizations (id, legal_name, status, notes, assigned_reviewer_id, primary_focus, countries) values
  (pg_temp.id('org'), 'E2E Fixture Ministry', 'under_review', null, null, array['Evangelism'], array['Kenya']),
  (pg_temp.id('other_org'), 'E2E Fixture Other Ministry', 'under_review', null, null, array['Evangelism'], array['Kenya']);
insert into public.profiles (id, role, organization_id, display_name) values
  (pg_temp.id('ministry'), 'ministry', pg_temp.id('org'), null),
  (pg_temp.id('other_ministry'), 'ministry', pg_temp.id('other_org'), null),
  (pg_temp.id('donor'), 'donor', null, null),
  (pg_temp.id('reviewer'), 'reviewer', null, 'E2E reviewer'),
  (pg_temp.id('admin'), 'admin', null, 'E2E admin');
update public.organizations set notes = 'E2E fixture internal note', assigned_reviewer_id = pg_temp.id('reviewer');

insert into public.applications (id, organization_id, status, cycle_year, ai_summary, findings_shared_at, relational_diligence_exception)
values (pg_temp.id('app'), pg_temp.id('org'), 'more_info_requested', 2026, 'E2E fixture AI text', now(), 'E2E fixture exception'),
       (pg_temp.id('other_app'), pg_temp.id('other_org'), 'inquiry_approved', 2026, 'E2E fixture AI text', now(), 'E2E fixture exception');
insert into public.inquiry_responses (application_id, lead_name, legal_action, raw_data)
values (pg_temp.id('app'), 'E2E lead', false, '{}');
insert into public.documents (id, application_id, document_type, file_name, storage_path, review_notes, reviewed)
values (pg_temp.id('doc'), pg_temp.id('app'), 'IRS Form 990', 'e2e.pdf', pg_temp.id('org') || '/documents/e2e/e2e.pdf', 'E2E fixture review note', false);
insert into public.reviewer_notes (application_id, note, is_internal) values
  (pg_temp.id('app'), 'E2E fixture internal note', true), (pg_temp.id('app'), 'E2E fixture shared note', false);
insert into public.external_checks (application_id, source, status) values (pg_temp.id('app'), 'website_check', 'pass');
insert into storage.objects (bucket_id, name) values ('ministry-documents', pg_temp.id('org') || '/documents/e2e/e2e.pdf');

-- 2. A ministry reads its record without SAVE's own columns -----------------------

do $$
declare c record; v_read constant jsonb := '{
  "applications": ["id","organization_id","status","created_at","updated_at"],
  "documents": ["id","application_id","document_type","file_name","storage_path","file_size_bytes","uploaded_at","reviewed"],
  "organizations": ["id","created_at","updated_at","legal_name","dba_name","ein","year_founded","state_of_incorporation","entity_type","primary_focus","geographic_scope","countries","website_url","status"]
}';
begin
  for c in
    select table_name t, column_name col, v_read -> table_name ? column_name as allowed
      from information_schema.columns
     where table_schema = 'public' and table_name in ('applications','documents','organizations')
     order by 1, 2
  loop
    if c.allowed then
      perform pg_temp.expect(format('ministry reads %s.%s', c.t, c.col),
        pg_temp.as_session('ministry', format('select count(%I) >= 0 from public.%I', c.col, c.t)), 'read: true');
    else
      perform pg_temp.expect(format('ministry is refused %s.%s', c.t, c.col),
        pg_temp.as_session('ministry', format('select max(%I::text) from public.%I', c.col, c.t)), '42501 permission denied%');
    end if;
  end loop;
  foreach c.t in array array['applications','documents','organizations'] loop
    perform pg_temp.expect(format('ministry is refused the whole %s row', c.t),
      pg_temp.as_session('ministry', format('select x::text from (select * from public.%I) x', c.t)), '42501 permission denied%');
  end loop;
end $$;

select pg_temp.expect('ministry reads only its own application',
  pg_temp.as_session('ministry', 'select string_agg(id::text, '','') from public.applications'), 'read: ' || pg_temp.id('app'));
select pg_temp.expect('ministry reads only its own organization',
  pg_temp.as_session('ministry', 'select string_agg(id::text, '','') from public.organizations'), 'read: ' || pg_temp.id('org'));
select pg_temp.expect('ministry reads only its own document',
  pg_temp.as_session('other_ministry', 'select count(id) from public.documents'), 'read: 0');
select pg_temp.expect('a column cannot be read by filtering on it',
  pg_temp.as_session('ministry', 'select count(id) from public.applications where ai_summary like ''E2E%'''), '42501 permission denied%');

-- 3. SAVE's records are closed to every session ------------------------------------

do $$
declare t text; who text;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public' and tablename not in (
      'applications','documents','inquiry_responses','vetting_responses','organizations','profiles','public_preview')
     order by 1
  loop
    foreach who in array array['ministry','donor','reviewer','admin','anon'] loop
      perform pg_temp.expect(format('%s: %s cannot read it', t, who),
        pg_temp.as_session(who, format('select count(*) from public.%I', t)), '42501 permission denied%');
      perform pg_temp.expect(format('%s: %s cannot write it', t, who),
        pg_temp.as_session(who, format('insert into public.%I default values', t)), '42501 permission denied%');
      perform pg_temp.expect(format('%s: %s cannot remove from it', t, who),
        pg_temp.as_session(who, format('delete from public.%I', t)), '42501 permission denied%');
    end loop;
  end loop;
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'public_preview' order by 1 loop
    perform pg_temp.expect(format('%s: a visitor cannot read it', t),
      pg_temp.as_session('anon', format('select count(*) from public.%I', t)), '42501 permission denied%');
  end loop;
end $$;
select pg_temp.expect('a visitor reads the public preview switch',
  pg_temp.as_session('anon', 'select count(*) >= 0 from public.public_preview'), 'read: true');

create table public.e2e_new_table (id int);
select pg_temp.report('a new table starts closed to sessions, and open to the server',
  not has_table_privilege('anon', 'public.e2e_new_table', 'select')
  and not has_table_privilege('authenticated', 'public.e2e_new_table', 'select')
  and has_table_privilege('service_role', 'public.e2e_new_table', 'select'));
drop table public.e2e_new_table;

-- 4. Staff sessions cannot go round the server ------------------------------------------

do $$
declare who text;
begin
  foreach who in array array['reviewer','admin'] loop
    perform pg_temp.expect(who || ' cannot change a document directly',
      pg_temp.as_session(who, 'update public.documents set reviewed = true'), '42501 permission denied%');
    perform pg_temp.expect(who || ' cannot remove a document directly',
      pg_temp.as_session(who, 'delete from public.documents'), '42501 permission denied%');
    perform pg_temp.expect(who || ' cannot change a role directly',
      pg_temp.as_session(who, 'update public.profiles set role = ''admin'''), '42501 permission denied%');
    perform pg_temp.expect(who || ' cannot add an account directly',
      pg_temp.as_session(who, format('insert into public.profiles (id, role) values (%L, ''admin'')', gen_random_uuid())), '42501 permission denied%');
    perform pg_temp.expect(who || ' cannot open a stored file without the server recording it',
      pg_temp.as_session(who, 'select count(*) from storage.objects'), 'read: 0');
    perform pg_temp.expect(who || ' cannot replace a stored file',
      pg_temp.as_session(who, 'update storage.objects set name = name || ''x'''), 'wrote: 0');
    perform pg_temp.expect(who || ' cannot add a stored file',
      pg_temp.as_session(who, format('insert into storage.objects (bucket_id, name) values (''ministry-documents'', %L)', pg_temp.id('org') || '/x.pdf')), '42501%');
    perform pg_temp.expect(who || ' cannot move an application directly',
      pg_temp.as_session(who, 'update public.applications set status = ''approved'''), 'wrote: 0');
  end loop;
end $$;
select pg_temp.expect('nobody edits their own profile directly',
  pg_temp.as_session('ministry', 'update public.profiles set display_name = ''x'''), '42501 permission denied%');
select pg_temp.expect('everyone reads their own profile',
  pg_temp.as_session('ministry', 'select string_agg(id::text, '','') from public.profiles'), 'read: ' || pg_temp.id('ministry'));

-- 5. What a ministry does still works -----------------------------------------------------

select pg_temp.expect('ministry adds a document as the form sends it',
  pg_temp.as_session('ministry', format(
    'insert into public.documents (application_id, document_type, file_name, file_size_bytes, review_notes, reviewed, reviewer_id, storage_path, uploaded_by)
     values (%L, ''Budget'', ''b.pdf'', 10, null, false, null, %L, %L)',
    pg_temp.id('app'), pg_temp.id('org') || '/documents/budget/b.pdf', pg_temp.id('ministry'))), 'wrote: 1');
select pg_temp.expect('ministry cannot add one already reviewed',
  pg_temp.as_session('ministry', format(
    'insert into public.documents (application_id, document_type, file_name, reviewed, storage_path) values (%L, ''Budget'', ''b.pdf'', true, %L)',
    pg_temp.id('app'), pg_temp.id('org') || '/documents/budget/b.pdf')), '42501%');
select pg_temp.expect('ministry stores a file in its own folder',
  pg_temp.as_session('ministry', format('insert into storage.objects (bucket_id, name) values (''ministry-documents'', %L)', pg_temp.id('org') || '/documents/new.pdf')), 'wrote: 1');
select pg_temp.expect('ministry reads its own stored files',
  pg_temp.as_session('ministry', 'select count(*) from storage.objects'), 'read: 1');
select pg_temp.expect('ministry changes its identity details while the inquiry is open',
  pg_temp.as_session('ministry', 'update public.organizations set legal_name = ''E2E Fixture Ministry, Inc.'', year_founded = 1999'), 'wrote: 1');
select pg_temp.expect('ministry cannot change SAVE''s note about it',
  pg_temp.as_session('ministry', 'update public.organizations set notes = null'), '42501 permission denied%');
select pg_temp.expect('ministry saves its inquiry as the form does',
  pg_temp.as_session('ministry', format(
    'insert into public.inquiry_responses (application_id, lead_name, legal_action, raw_data, submitted_at)
     values (%L, ''E2E lead'', true, ''{"legal_action_details":""}'', null)
     on conflict (application_id) do update set lead_name = excluded.lead_name, legal_action = excluded.legal_action, raw_data = excluded.raw_data, submitted_at = null',
    pg_temp.id('app'))), 'wrote: 1');
select pg_temp.expect('another ministry saves its Complete Application as the form does',
  pg_temp.as_session('other_ministry', format(
    'insert into public.vetting_responses (application_id, raw_data, submitted_at) values (%L, ''{"recent_legal_action":true}'', null)
     on conflict (application_id) do update set raw_data = excluded.raw_data, submitted_at = null',
    pg_temp.id('other_app'))), 'wrote: 1');

-- 6. A Yes is explained when it is submitted ------------------------------------------------

do $$
declare
  f text; who text; v_sql text; r record;
  labels constant jsonb := '{"legal_action":"Legal action","moral_failure":"Moral failure","financial_investigation":"Financial investigation"}';
begin
  foreach f in array array['legal_action','moral_failure','financial_investigation'] loop
    for r in select * from (values
      ('no explanation', null::text, false),
      ('an empty explanation', '', false),
      ('nine characters', 'nine char', false),
      ('blank lines', E'\n\n\n\n\n \t \n\n\n\n\n', false),
      ('nine characters and padding', '   nine char   ', false),
      ('1,001 characters', repeat('x', 1001), false),
      ('ten characters', 'ten chars.', true),
      ('1,000 characters', repeat('x', 1000), true)
    ) v(label, details, ok) loop
      foreach who in array array['ministry','server'] loop
        v_sql := format('update public.inquiry_responses set submitted_at = now(), %I = true, raw_data = %L where application_id = %L',
          f, jsonb_build_object(f || '_details', r.details), pg_temp.id('app'));
        perform pg_temp.expect(format('inquiry, %s, Yes with %s, by the %s: %s', f, r.label, who, case when r.ok then 'accepted' else 'refused' end),
          pg_temp.as_session(who, v_sql), case when r.ok then 'wrote: 1' else 'PT400 ' || (labels ->> f) || ': explain your Yes answer%' end);
      end loop;
      v_sql := format('insert into public.vetting_responses (application_id, submitted_at, raw_data) values (%L, now(), %L)',
        pg_temp.id('other_app'), jsonb_build_object('recent_' || f, true, 'recent_' || f || '_details', r.details));
      perform pg_temp.expect(format('Complete Application, %s, Yes with %s: %s', f, r.label, case when r.ok then 'accepted' else 'refused' end),
        pg_temp.as_session('other_ministry', v_sql), case when r.ok then 'wrote: 1' else 'PT400 ' || (labels ->> f) || ': explain your Yes answer%' end);
    end loop;

    perform pg_temp.expect(format('inquiry, %s, No needs no explanation', f),
      pg_temp.as_session('ministry', format('update public.inquiry_responses set submitted_at = now(), %I = false', f)), 'wrote: 1');
    perform pg_temp.expect(format('inquiry, %s, a draft may be unfinished', f),
      pg_temp.as_session('ministry', format('update public.inquiry_responses set %I = true', f)), 'wrote: 1');
    perform pg_temp.expect(format('Complete Application, %s, a Yes sent as text is still a Yes', f),
      pg_temp.as_session('other_ministry', format('insert into public.vetting_responses (application_id, submitted_at, raw_data) values (%L, now(), %L)',
        pg_temp.id('other_app'), jsonb_build_object('recent_' || f, 'Yes'))), 'PT400%');
    perform pg_temp.expect(format('Complete Application, %s, No and unanswered need none', f),
      pg_temp.as_session('other_ministry', format('insert into public.vetting_responses (application_id, submitted_at, raw_data) values (%L, now(), %L)',
        pg_temp.id('other_app'), jsonb_build_object('recent_' || f, false))), 'wrote: 1');
  end loop;
end $$;

-- An answer to the earlier wording, kept beside the present one, is not one of
-- these answers.
select pg_temp.expect('an earlier Yes kept on record does not block a No for five years',
  pg_temp.as_session('ministry', 'update public.inquiry_responses set submitted_at = now(), legal_action = false,
    raw_data = ''{"risk_answers_earlier_wording":{"legal_action":true,"moral_failure":null,"financial_investigation":null}}'''), 'wrote: 1');

-- After submission: an answer cannot be turned into an unexplained Yes, and an
-- explanation cannot be blanked.
update public.inquiry_responses set submitted_at = now(), moral_failure = true,
  raw_data = '{"moral_failure_details":"E2E fixture explanation."}' where application_id = pg_temp.id('app');
select pg_temp.expect('after submission, a No cannot become an unexplained Yes',
  pg_temp.as_session('ministry', 'update public.inquiry_responses set legal_action = true'), 'PT400 Legal action%');
select pg_temp.expect('after submission, an explanation cannot be blanked',
  pg_temp.as_session('ministry', 'update public.inquiry_responses set raw_data = ''{}'''), 'PT400 Moral failure%');
select pg_temp.expect('after submission, another answer can still be corrected while SAVE has asked for more',
  pg_temp.as_session('ministry', 'update public.inquiry_responses set lead_name = ''E2E new lead'''), 'wrote: 1');

-- An unexplained Yes submitted before this rule is history: untouched, and not in
-- the way of anything else.
set local session_replication_role = replica;
update public.inquiry_responses set legal_action = true, moral_failure = null, raw_data = '{}' where application_id = pg_temp.id('app');
set local session_replication_role = origin;
select pg_temp.expect('an earlier unexplained Yes does not stop other changes',
  pg_temp.as_session('server', format('update public.inquiry_responses set lead_name = ''E2E lead'' where application_id = %L', pg_temp.id('app'))), 'wrote: 1');
select pg_temp.report('an earlier unexplained Yes is left as it was',
  (select legal_action and raw_data = '{}' from public.inquiry_responses where application_id = pg_temp.id('app')));
select pg_temp.expect('submitting it again needs the explanation',
  pg_temp.as_session('ministry', 'with cleared as (select 1) update public.inquiry_responses set submitted_at = null'), 'wrote: 1');
update public.inquiry_responses set submitted_at = null where application_id = pg_temp.id('app');
select pg_temp.expect('submitting it again without one is refused',
  pg_temp.as_session('ministry', 'update public.inquiry_responses set submitted_at = now()'), 'PT400 Legal action%');

\o
\pset tuples_only on
\pset format unaligned
select 'FAIL ' || check_name || coalesce(' [' || left(detail, 140) || ']', '') from _results where not ok order by n;
select case when bool_and(ok) then 'ALL PASS' else count(*) filter (where not ok) || ' FAILED' end || ' (' || count(*) || ' checks)' from _results;
do $$ begin if exists (select 1 from _results where not ok) then raise exception 'ministry-confidentiality: some checks failed'; end if; end $$;

rollback;
