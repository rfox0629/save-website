-- Database test: an application is declined by two people, without a Brief
-- (USA-387).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/decline-with-two-people.test.sql
--
-- Every case starts from the same application: complete, scored, no Brief. Its
-- effect is undone afterwards. Two people acting at the same moment are covered
-- with real connections by concurrency-assessment-race.sh, what each role reads
-- by conflict-access.test.sql, and a Brief that exists by
-- assessment-integrity.test.sql.

\o /dev/null
begin;

create temp table _results (n serial, check_name text, ok boolean, detail text);
create temp table _ids (name text primary key, id uuid not null default gen_random_uuid());
create function pg_temp.id(p_name text) returns uuid language sql stable
  as $$ select id from _ids where name = p_name $$;
create function pg_temp.actor(p_name text) returns jsonb language sql stable as $$
  select jsonb_build_object('id', id, 'name', 'E2E ' || p_name, 'email', 'e2e-387-' || p_name || '@example.test') from _ids where name = p_name
$$;
create function pg_temp.report(p_name text, p_ok boolean, p_detail text default null)
returns void language sql as $$
  insert into _results (check_name, ok, detail) values (p_name, coalesce(p_ok, false), p_detail)
$$;

-- 1. The fixture -----------------------------------------------------------------

insert into _ids (name) select unnest(array[
  'org', 'app', 'early', 'doc', 'check', 'flag', 'score', 'admin', 'secondadmin', 'reviewer', 'colleague',
  'conflicted', 'deactivated', 'donor', 'ministry', 'stranger']);
insert into auth.users (id, instance_id, aud, role, email)
select id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e2e-387-' || name || '@example.test'
  from _ids where name in ('admin', 'secondadmin', 'reviewer', 'colleague', 'conflicted', 'deactivated', 'donor', 'ministry', 'stranger');
insert into public.organizations (id, legal_name) values (pg_temp.id('org'), 'E2E Fixture Ministry');
insert into public.profiles (id, role, organization_id, display_name, deactivated_at) values
  (pg_temp.id('admin'), 'admin', null, 'E2E admin', null),
  (pg_temp.id('secondadmin'), 'admin', null, 'E2E secondadmin', null),
  (pg_temp.id('reviewer'), 'reviewer', null, 'E2E reviewer', null),
  (pg_temp.id('colleague'), 'reviewer', null, 'E2E colleague', null),
  (pg_temp.id('conflicted'), 'admin', null, 'E2E conflicted', null),
  (pg_temp.id('deactivated'), 'admin', null, 'E2E deactivated', now()),
  (pg_temp.id('donor'), 'donor', null, null, null),
  (pg_temp.id('ministry'), 'ministry', pg_temp.id('org'), null, null);
insert into public.applications (id, organization_id, status) values
  (pg_temp.id('app'), pg_temp.id('org'), 'under_review'), (pg_temp.id('early'), pg_temp.id('org'), 'inquiry_approved');
insert into public.inquiry_responses (application_id, submitted_at, lead_name) values (pg_temp.id('app'), now(), 'E2E leader');
insert into public.vetting_responses (application_id, submitted_at) values (pg_temp.id('app'), now());
insert into public.vetting_responses (application_id) values (pg_temp.id('early'));
insert into public.documents (id, application_id, document_type, file_name, storage_path)
  values (pg_temp.id('doc'), pg_temp.id('app'), 'budget', 'E2E.pdf', pg_temp.id('org') || '/E2E.pdf');
insert into public.scores (id, application_id, total_score) values (pg_temp.id('score'), pg_temp.id('app'), 80);
insert into public.external_checks (id, application_id, source, status) values (pg_temp.id('check'), pg_temp.id('app'), 'website', 'pass');
insert into public.risk_flags (id, application_id, severity, category, flag_code, description)
  values (pg_temp.id('flag'), pg_temp.id('app'), 'medium', 'external', 'E2E_FLAG', 'E2E fixture');
insert into public.assessment_declarations (application_id, role, stage, declarant_id, relationships, has_disqualifying_conflict)
  values (pg_temp.id('early'), 'staff_member', 'stepping_aside', pg_temp.id('conflicted'), 'E2E fixture: family', true);

-- 2. Acting, and undoing it ---------------------------------------------------------

create function pg_temp.act(p_call text) returns jsonb language plpgsql as $$
declare v text;
begin
  perform set_config('role', 'service_role', true);
  execute p_call into v;
  perform set_config('role', 'none', true);
  return nullif(v, '')::jsonb;
end $$;
create function pg_temp.proposal() returns uuid language sql as $$
  select id from public.decline_proposals where application_id = pg_temp.id('app') and outcome is null $$;
create function pg_temp.propose(p_who text, p_reasons text default 'E2E: nobody oversees the accounts', p_app text default 'app', p_declared text default 'None')
returns jsonb language sql as $$
  select pg_temp.act(format('select public.assessment_propose_decline(%L, %L, %L, %L)', pg_temp.id(p_app), p_reasons,
    jsonb_build_object('relationships', p_declared), pg_temp.actor(p_who))) $$;
create function pg_temp.approve(p_who text, p_id uuid default pg_temp.proposal(), p_declared text default 'None') returns jsonb language sql as $$
  select pg_temp.act(format('select public.assessment_approve_decline(%L, %L, %L, %L)', pg_temp.id('app'), p_id,
    jsonb_build_object('relationships', p_declared), pg_temp.actor(p_who))) $$;
create function pg_temp.send_back(p_who text, p_note text default 'E2E: say which accounts', p_declared text default 'None') returns jsonb language sql as $$
  select pg_temp.act(format('select public.assessment_send_back_decline(%L, %L, %L, %L, %L)', pg_temp.id('app'), pg_temp.proposal(), p_note,
    jsonb_build_object('relationships', p_declared), pg_temp.actor(p_who))) $$;
create function pg_temp.withdraw(p_who text) returns jsonb language sql as $$
  select pg_temp.act(format('select public.assessment_withdraw_decline(%L, %L, %L)', pg_temp.id('app'), pg_temp.proposal(), pg_temp.actor(p_who))) $$;

create function pg_temp.marks() returns jsonb language plpgsql as $$
declare t regclass; v text; r jsonb := '{}';
begin
  for t in select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('select md5(coalesce(string_agg(x::text, ''|'' order by x::text), '''')) from %s x', t) into v;
    r := r || jsonb_build_object(t::text, v);
  end loop;
  return r;
end $$;

-- Runs the setup, then the step, which must end like p_like ('done', or a
-- refusal that saved nothing), with p_expect true of the database afterwards.
create function pg_temp.case_of(p_name text, p_setup text, p_step text, p_like text, p_expect text default 'true')
returns void language plpgsql as $$
declare v_got text := 'done'; v_before jsonb; v_same boolean := true; v_ok boolean := false;
begin
  begin
    execute 'do $steps$ begin ' || p_setup || ' end $steps$';
    v_before := pg_temp.marks();
    begin execute 'do $steps$ begin ' || p_step || ' end $steps$';
    exception when others then v_got := sqlstate || ': ' || sqlerrm; end;
    perform set_config('role', 'none', true);
    if v_got <> 'done' then v_same := pg_temp.marks() = v_before; end if;
    execute 'select ' || p_expect into v_ok;
    raise exception 'E2E: roll back';
  exception when others then
    if sqlerrm <> 'E2E: roll back' then v_got := 'setup: ' || sqlstate || ': ' || sqlerrm; end if;
  end;
  perform pg_temp.report(p_name, v_got like p_like and v_same and v_ok, v_got || case when v_same then '' else ' (something was saved)' end);
end $$;

create function pg_temp.fail_write() returns trigger language plpgsql
  as $$ begin raise exception 'E2E: simulated write failure'; end $$;
-- Every table a step writes to is made to fail in turn: then nothing is saved.
create function pg_temp.all_or_nothing(p_name text, p_setup text, p_step text) returns void language plpgsql as $$
declare v_before jsonb; v_changed text[]; t text; v_error text; v_same boolean;
begin
  begin
    execute 'do $steps$ begin ' || p_setup || ' end $steps$';
    v_before := pg_temp.marks();
    execute 'do $steps$ begin ' || p_step || ' end $steps$';
    select array_agg(key order by key) into v_changed from jsonb_each_text(pg_temp.marks()) m where m.value <> v_before ->> m.key;
    raise exception 'E2E: roll back';
  exception when others then v_error := sqlerrm; end;
  perform pg_temp.report(p_name || ': (test) writes ' || array_to_string(v_changed, ', '), v_error = 'E2E: roll back' and cardinality(v_changed) > 1, v_error);
  foreach t in array coalesce(v_changed, '{}') loop
    v_same := null;
    begin
      execute 'do $steps$ begin ' || p_setup || ' end $steps$';
      v_before := pg_temp.marks();
      execute format('create trigger a_e2e_fail before insert or update or delete on public.%I for each row execute function pg_temp.fail_write()', t);
      begin execute 'do $steps$ begin ' || p_step || ' end $steps$'; v_error := 'it did not fail';
      exception when others then v_error := sqlerrm; end;
      perform set_config('role', 'none', true);
      v_same := pg_temp.marks() = v_before;
      raise exception 'E2E: roll back';
    exception when others then null; end;
    perform pg_temp.report(p_name || ': nothing is saved when writing ' || t || ' fails', v_error = 'E2E: simulated write failure' and v_same, v_error);
  end loop;
end $$;

create function pg_temp.undecided() returns boolean language sql as $$
  select decision is null and decision_notes is null and status = 'under_review' from public.applications where id = pg_temp.id('app') $$;
create function pg_temp.declined(p_by text) returns boolean language sql as $$
  select decision = 'declined' and status = 'declined' and decision_notes = 'E2E: nobody oversees the accounts'
         and decision_actor_id = pg_temp.id(p_by) and decision_made_by = pg_temp.id(p_by) and decision_actor_name = 'E2E ' || p_by
         and decision_date is not null and evidence_reopened_at is null
    from public.applications where id = pg_temp.id('app') $$;

-- 3. Proposing ---------------------------------------------------------------------------

select pg_temp.case_of('propose: recorded with its reasons, person and declaration, and declines nothing', '',
  $s$ perform pg_temp.propose('reviewer'); $s$, 'done', $s$ pg_temp.undecided()
    and exists (select 1 from public.decline_proposals where application_id = pg_temp.id('app') and outcome is null
                and reasons = 'E2E: nobody oversees the accounts' and proposed_actor_id = pg_temp.id('reviewer') and proposed_actor_name = 'E2E reviewer')
    and (select count(*) from public.staff_audit_events where application_id = pg_temp.id('app')) = 1
    and exists (select 1 from public.staff_audit_events where action = 'decline_proposed' and actor_id = pg_temp.id('reviewer') and reason = 'E2E: nobody oversees the accounts')
    and exists (select 1 from public.assessment_declarations where application_id = pg_temp.id('app') and declarant_id = pg_temp.id('reviewer')
                and role = 'assessment_lead' and stage = 'decline_proposal' and not has_disqualifying_conflict) $s$);
select pg_temp.case_of('propose: needs written reasons', '', $s$ perform pg_temp.propose('reviewer', ' no '); $s$, 'PT400: Declining an application needs a written reason%');
select pg_temp.case_of('propose: needs a declaration', '', $s$ perform pg_temp.propose('reviewer', p_declared => ' '); $s$, 'PT400: Complete the conflict-of-interest declaration%');
select pg_temp.case_of('propose: waits for the Complete Application', '', $s$ perform pg_temp.propose('reviewer', p_app => 'early'); $s$, 'PT400: The ministry''s Complete Application%');
select pg_temp.case_of('propose: an application moved on without one still waits', $s$ update public.applications set status = 'under_review' where id = pg_temp.id('early'); $s$,
  $s$ perform pg_temp.propose('reviewer', p_app => 'early'); $s$, 'PT400: The ministry''s Complete Application%');
select pg_temp.case_of('propose: refused to ' || who, '', format('perform pg_temp.propose(%L);', who), 'PT403: %')
  from unnest(array['deactivated', 'donor', 'ministry', 'stranger', 'conflicted']) who;
select pg_temp.case_of('propose: one at a time', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.propose('admin'); $s$, 'PT409: A decline is already proposed%');
select pg_temp.all_or_nothing('propose', '', $s$ perform pg_temp.propose('reviewer'); $s$);

-- 4. Approving -----------------------------------------------------------------------------

select pg_temp.case_of('approve: ' || approver || ' after ' || proposer || ' declines it, with both people on record',
  format('perform pg_temp.propose(%L);', proposer), format('perform pg_temp.approve(%L);', approver), 'done',
  format($s$ pg_temp.declined(%1$L)
    and exists (select 1 from public.decline_proposals where outcome = 'approved' and outcome_actor_id = pg_temp.id(%1$L) and outcome_at is not null and proposed_actor_id = pg_temp.id(%2$L))
    and (select count(*) from public.staff_audit_events where action = 'decision_recorded' and actor_id = pg_temp.id(%1$L) and reason = 'E2E: nobody oversees the accounts'
          and details ->> 'decision' = 'declined' and details #>> '{proposed_by,id}' = pg_temp.id(%2$L)::text and details #>> '{proposed_by,name}' = 'E2E ' || %2$L) = 1
    and exists (select 1 from public.assessment_declarations where declarant_id = pg_temp.id(%1$L) and role = 'second_reviewer' and stage = 'decline_approval')
    and not exists (select 1 from public.donor_briefs where application_id = pg_temp.id('app'))
    and not exists (select 1 from app_private.briefs_in_force() f join public.donor_briefs d using (slug) where d.application_id = pg_temp.id('app')) $s$, approver, proposer))
  from (values ('admin', 'reviewer'), ('reviewer', 'admin'), ('secondadmin', 'admin')) t(approver, proposer);
select pg_temp.case_of('approve: never by the person who proposed it', $s$ perform pg_temp.propose('admin'); $s$, $s$ perform pg_temp.approve('admin'); $s$, 'PT403: You proposed this decline%', 'pg_temp.undecided()');
select pg_temp.case_of('approve: the table refuses the same person too', $s$ perform pg_temp.propose('admin'); $s$,
  $s$ update public.decline_proposals set outcome = 'approved', outcome_at = now(), outcome_actor_id = proposed_actor_id where application_id = pg_temp.id('app') and outcome is null; $s$, '23514: %decline_proposals_two_people%');
select pg_temp.case_of('approve: two reviewers without an administrator cannot', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.approve('colleague'); $s$, 'PT403: A SAVE administrator has to be one%', 'pg_temp.undecided()');
select pg_temp.case_of('approve: nor when the administrator who proposed it is one no longer',
  $s$ perform pg_temp.propose('admin'); update public.profiles set role = 'reviewer' where id = pg_temp.id('admin'); $s$, $s$ perform pg_temp.approve('reviewer'); $s$, 'PT403: A SAVE administrator has to be one%');
select pg_temp.case_of('approve: needs a declaration', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.approve('admin', p_declared => ''); $s$, 'PT400: Complete the conflict-of-interest declaration%');
select pg_temp.case_of('approve: refused to ' || who, $s$ perform pg_temp.propose('reviewer'); $s$, format('perform pg_temp.approve(%L);', who), 'PT403: %', 'pg_temp.undecided()')
  from unnest(array['deactivated', 'donor', 'ministry', 'stranger', 'conflicted']) who;
select pg_temp.case_of('approve: refused without a proposal', '', $s$ perform pg_temp.approve('admin'); $s$, 'PT409: This proposal to decline is no longer open%', 'pg_temp.undecided()');
select pg_temp.case_of('approve: refused for another proposal than the one shown', $s$ perform pg_temp.propose('reviewer'); $s$,
  $s$ perform pg_temp.approve('admin', gen_random_uuid()); $s$, 'PT409: This proposal to decline is no longer open%', 'pg_temp.undecided()');
select pg_temp.case_of('approve: refused once it was sent back', $s$ perform pg_temp.propose('reviewer'); perform set_config('e2e.was', pg_temp.proposal()::text, true); perform pg_temp.send_back('admin'); $s$,
  $s$ perform pg_temp.approve('admin', current_setting('e2e.was')::uuid); $s$, 'PT409: This proposal to decline is no longer open%', 'pg_temp.undecided()');
select pg_temp.all_or_nothing('approve', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.approve('admin'); $s$);

-- What changed since has to be read again, and the decline proposed again.
select pg_temp.case_of('changed: not approved after ' || what, $s$ perform pg_temp.propose('reviewer'); $s$ || change, $s$ perform pg_temp.approve('admin'); $s$, 'PT409: %changed after this was proposed%',
    $s$ pg_temp.undecided() and public.decline_proposal_open(pg_temp.id('app')) ->> 'problem' like '%changed after%' $s$)
  from (values
    ('the ministry adds a document', $s$ insert into public.documents (application_id, document_type, file_name, storage_path) values (pg_temp.id('app'), 'bylaws', 'E2E 2.pdf', 'e2e'); $s$),
    ('the Complete Application changes', $s$ update public.vetting_responses set submitted_at = now() + interval '1 minute' where application_id = pg_temp.id('app'); $s$),
    ('the inquiry changes', $s$ update public.inquiry_responses set lead_name = 'E2E someone else' where application_id = pg_temp.id('app'); $s$),
    ('the ministry''s identity changes', $s$ update public.organizations set legal_name = 'E2E Renamed Ministry' where id = pg_temp.id('org'); $s$),
    ('the score changes', $s$ update public.scores set total_score = 60 where id = pg_temp.id('score'); $s$),
    ('a check changes', $s$ update public.external_checks set status = 'flag' where id = pg_temp.id('check'); $s$),
    ('a risk flag is resolved', $s$ update public.risk_flags set resolved = true where id = pg_temp.id('flag'); $s$)
  ) t(what, change);
select pg_temp.case_of('changed: the second reviewer''s own reading changes nothing',
  $s$ perform pg_temp.propose('reviewer');
      update public.documents set reviewed = true where id = pg_temp.id('doc');
      insert into public.reviewer_notes (application_id, reviewer_id, note) values (pg_temp.id('app'), pg_temp.id('admin'), 'E2E fixture note');
      update public.organizations set assigned_reviewer_id = pg_temp.id('admin') where id = pg_temp.id('org'); $s$,
  $s$ perform pg_temp.approve('admin'); $s$, 'done', $s$ pg_temp.declined('admin') $s$);
select pg_temp.case_of('changed: proposed again, it can be approved, and the first proposal is kept',
  $s$ perform pg_temp.propose('reviewer', 'E2E: an earlier wording'); update public.scores set total_score = 60 where id = pg_temp.id('score'); $s$,
  $s$ perform pg_temp.propose('reviewer'); perform pg_temp.approve('admin'); $s$, 'done',
  $s$ pg_temp.declined('admin') and exists (select 1 from public.decline_proposals where outcome = 'replaced' and reasons = 'E2E: an earlier wording') $s$);
select pg_temp.case_of('proposer: not approved once they declare a conflict',
  $s$ perform pg_temp.propose('reviewer'); perform public.assessment_declare_conflict(pg_temp.id('app'), 'staff_member', 'stepping_aside', 'E2E: a relative', pg_temp.actor('reviewer')); $s$,
  $s$ perform pg_temp.approve('admin'); $s$, 'PT409: The person who proposed this has since declared a conflict%', 'pg_temp.undecided()');
select pg_temp.case_of('proposer: a colleague can propose it instead',
  $s$ perform pg_temp.propose('reviewer'); perform public.assessment_declare_conflict(pg_temp.id('app'), 'staff_member', 'stepping_aside', 'E2E: a relative', pg_temp.actor('reviewer')); $s$,
  $s$ perform pg_temp.propose('colleague'); perform pg_temp.approve('admin'); $s$, 'done', $s$ pg_temp.declined('admin') $s$);
select pg_temp.case_of('proposer: not approved once their account is closed',
  $s$ perform pg_temp.propose('reviewer'); update public.profiles set deactivated_at = now() where id = pg_temp.id('reviewer'); $s$,
  $s$ perform pg_temp.approve('admin'); $s$, 'PT409: The person who proposed this no longer works%', 'pg_temp.undecided()');

-- 5. Sending back and withdrawing ----------------------------------------------------------------

select pg_temp.case_of('send back: by a second person, with why, and nothing is declined', $s$ perform pg_temp.propose('admin'); $s$, $s$ perform pg_temp.send_back('reviewer'); $s$, 'done',
  $s$ pg_temp.undecided() and pg_temp.proposal() is null
    and exists (select 1 from public.decline_proposals where outcome = 'sent_back' and outcome_note = 'E2E: say which accounts' and outcome_actor_id = pg_temp.id('reviewer'))
    and exists (select 1 from public.staff_audit_events where action = 'decline_sent_back' and reason = 'E2E: say which accounts' and actor_id = pg_temp.id('reviewer'))
    and exists (select 1 from public.assessment_declarations where declarant_id = pg_temp.id('reviewer') and stage = 'decline_send_back') $s$);
select pg_temp.case_of('send back: needs a written reason', $s$ perform pg_temp.propose('admin'); $s$, $s$ perform pg_temp.send_back('reviewer', ''); $s$, 'PT400: Sending a decline back needs%');
select pg_temp.case_of('send back: needs a declaration', $s$ perform pg_temp.propose('admin'); $s$, $s$ perform pg_temp.send_back('reviewer', p_declared => ''); $s$, 'PT400: Complete the conflict%');
select pg_temp.case_of('send back: not by the person who proposed it', $s$ perform pg_temp.propose('admin'); $s$, $s$ perform pg_temp.send_back('admin'); $s$, 'PT403: You proposed this decline%');
select pg_temp.case_of('send back: refused to ' || who, $s$ perform pg_temp.propose('admin'); $s$, format('perform pg_temp.send_back(%L);', who), 'PT403: %')
  from unnest(array['deactivated', 'donor', 'ministry', 'stranger', 'conflicted']) who;
select pg_temp.case_of('withdraw: by the person who proposed it', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.withdraw('reviewer'); $s$, 'done',
  $s$ pg_temp.undecided() and pg_temp.proposal() is null and exists (select 1 from public.staff_audit_events where action = 'decline_withdrawn' and actor_id = pg_temp.id('reviewer')) $s$);
select pg_temp.case_of('withdraw: by nobody else (' || who || ')', $s$ perform pg_temp.propose('reviewer'); $s$, format('perform pg_temp.withdraw(%L);', who), 'PT403: %')
  from unnest(array['admin', 'colleague', 'deactivated', 'donor', 'ministry', 'stranger', 'conflicted']) who;
select pg_temp.all_or_nothing('send back', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.send_back('admin'); $s$);
select pg_temp.all_or_nothing('withdraw', $s$ perform pg_temp.propose('reviewer'); $s$, $s$ perform pg_temp.withdraw('reviewer'); $s$);

-- 6. Afterwards -------------------------------------------------------------------------------------

select pg_temp.case_of('after: it is not declined twice', $s$ perform pg_temp.propose('reviewer'); perform pg_temp.approve('admin'); $s$,
  $s$ perform pg_temp.propose('reviewer'); $s$, 'PT400: SAVE has already recorded its decision%');
select pg_temp.case_of('after: reopened, the earlier decline stays on record beside a new one',
  $s$ perform pg_temp.propose('reviewer', 'E2E: an earlier wording'); perform pg_temp.approve('admin');
      perform public.evidence_collection_set(pg_temp.id('app'), true, 'E2E: the accounts arrived', null, pg_temp.actor('admin')); $s$,
  $s$ perform pg_temp.propose('admin'); perform pg_temp.approve('reviewer'); $s$, 'done',
  $s$ pg_temp.declined('reviewer') and exists (select 1 from public.staff_audit_events where action = 'decision_recorded'
      and details #>> '{previous,decision}' = 'declined' and details #>> '{previous,notes}' = 'E2E: an earlier wording' and details #>> '{previous,by}' = 'E2E admin') $s$);
select pg_temp.case_of('after: no Brief is published, whatever writes it', $s$ perform pg_temp.propose('reviewer'); perform pg_temp.approve('admin'); $s$,
  $s$ insert into public.donor_briefs (application_id, published) values (pg_temp.id('app'), true); $s$, 'PT400: SAVE declined this application%');
select pg_temp.case_of('record: a proposal is never ' || what, $s$ perform pg_temp.propose('reviewer'); perform pg_temp.send_back('admin'); $s$, change, '42501: %')
  from (values
    ('rewritten', $s$ update public.decline_proposals set reasons = 'E2E: rewritten later'; $s$),
    ('given another outcome', $s$ update public.decline_proposals set outcome = 'approved'; $s$),
    ('removed', $s$ delete from public.decline_proposals; $s$),
    ('emptied', $s$ truncate public.decline_proposals; $s$)) t(what, change);
select pg_temp.case_of('record: nor rewritten while it is open', $s$ perform pg_temp.propose('reviewer'); $s$,
  $s$ update public.decline_proposals set reasons = 'E2E: rewritten later', outcome = 'approved', outcome_at = now(), outcome_actor_id = pg_temp.id('admin'); $s$, '42501: %');

-- 7. No session reaches any of it ----------------------------------------------------------------------

select pg_temp.report('rights: ' || r || ' has none on decline_proposals', not has_table_privilege(r, 'public.decline_proposals', 'select, insert, update, delete, truncate'))
  from unnest(array['anon', 'authenticated']) r;
select pg_temp.report('rights: ' || r || ' cannot call ' || p.proname, not has_function_privilege(r, p.oid, 'execute'))
  from unnest(array['anon', 'authenticated']) r, pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname in ('public', 'app_private') and (p.proname like '%decline%' or p.proname = 'assessment_decide');

\o
\pset tuples_only on
\pset format unaligned
select 'FAIL ' || check_name || coalesce(' [' || detail || ']', '') from _results where not ok order by n;
select case when bool_and(ok) then 'ALL PASS' else count(*) filter (where not ok) || ' FAILED' end || ' (' || count(*) || ' checks)' from _results;
do $$ begin if exists (select 1 from _results where not ok) then raise exception 'decline-with-two-people: some checks failed'; end if; end $$;

rollback;
