-- Database test: Brief review actions are atomic.
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/atomic-brief-review.test.sql
--
-- It simulates a failed history write (a temporary trigger makes every insert
-- into brief_approval_events fail) and checks that approve, send-back and
-- withdrawal each leave the Brief exactly as it was. It then checks the
-- success path, the database's own author-is-not-approver and hash checks,
-- and that signed-in sessions cannot call the functions. Everything happens
-- in one transaction that is rolled back at the end.

begin;

create temp table _results (check_name text, ok boolean);

do $$
declare
  org uuid;
  app uuid;
  brief uuid;
  ver uuid;
  before_row text;
  after_row text;
  events_before int;
  events_after int;
  failed boolean;
  result jsonb;
  author uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  hash text := repeat('c', 64);
begin
  insert into auth.users (id, email, aud, role) values
    (author, 'e2e-author@example.test', 'authenticated', 'authenticated'),
    (reviewer, 'e2e-reviewer@example.test', 'authenticated', 'authenticated');
  insert into public.organizations (legal_name)
    values ('E2E fixture: Atomicity Test Ministry') returning id into org;
  insert into public.applications (organization_id)
    values (org) returning id into app;
  insert into public.donor_briefs (application_id, generated_at, generated_by, generated_actor_id, headline)
    values (app, now(), author, author, 'E2E fixture headline') returning id into brief;
  insert into public.brief_versions (brief_id, application_id, version, content, content_hash)
    values (brief, app, 1, '{"fixture": true}', hash) returning id into ver;

  -- Simulate a history-write failure for the next three actions.
  create function pg_temp.fail_history_write() returns trigger
    language plpgsql as $f$
    begin raise exception 'E2E: simulated history-write failure'; end $f$;
  create trigger e2e_fail_history_write
    before insert on public.brief_approval_events
    for each row execute function pg_temp.fail_history_write();

  -- 1. approve
  select to_jsonb(b)::text into before_row from public.donor_briefs b where id = brief;
  select count(*) into events_before from public.brief_approval_events where brief_id = brief;
  failed := false;
  begin
    perform public.brief_approve(brief, ver, hash, reviewer, 'E2E Reviewer', 'reviewer@example.test');
  exception when others then failed := true;
  end;
  select to_jsonb(b)::text into after_row from public.donor_briefs b where id = brief;
  select count(*) into events_after from public.brief_approval_events where brief_id = brief;
  insert into _results values ('approve: failed history write raises', failed);
  insert into _results values ('approve: Brief unchanged after failure', before_row = after_row);
  insert into _results values ('approve: no event after failure', events_before = events_after);

  -- 2. send back
  failed := false;
  begin
    perform public.brief_send_back(brief, ver, reviewer, 'E2E Reviewer', 'reviewer@example.test', 'E2E note');
  exception when others then failed := true;
  end;
  select to_jsonb(b)::text into after_row from public.donor_briefs b where id = brief;
  insert into _results values ('send back: failed history write raises', failed);
  insert into _results values ('send back: Brief unchanged after failure', before_row = after_row);

  -- 3. withdraw (make the Brief approved and published first, without events)
  drop trigger e2e_fail_history_write on public.brief_approval_events;
  update public.donor_briefs set approved_by = reviewer, approved_at = now(), approved_version_id = ver, published = true where id = brief;
  create trigger e2e_fail_history_write
    before insert on public.brief_approval_events
    for each row execute function pg_temp.fail_history_write();
  select to_jsonb(b)::text into before_row from public.donor_briefs b where id = brief;
  failed := false;
  begin
    perform public.brief_withdraw_approval(brief, null, null, null, 'E2E reason');
  exception when others then failed := true;
  end;
  select to_jsonb(b)::text into after_row from public.donor_briefs b where id = brief;
  insert into _results values ('withdraw: failed history write raises', failed);
  insert into _results values ('withdraw: Brief still approved and published after failure', before_row = after_row);

  -- Success path, with history writes working again.
  drop trigger e2e_fail_history_write on public.brief_approval_events;
  update public.donor_briefs set approved_by = null, approved_at = null, approved_version_id = null, published = false where id = brief;

  perform public.brief_approve(brief, ver, hash, reviewer, 'E2E Reviewer', 'reviewer@example.test');
  insert into _results values ('approve: Brief approved with this version',
    exists (select 1 from public.donor_briefs where id = brief and approved_by = reviewer and approved_version_id = ver and review_outcome = 'approved'));
  insert into _results values ('approve: exactly one approved event',
    (select count(*) from public.brief_approval_events where brief_id = brief and event = 'approved' and version_id = ver) = 1);

  result := public.brief_withdraw_approval(brief, null, null, null, 'E2E: wording changed');
  insert into _results values ('withdraw: reports revoked', (result->>'revoked')::boolean);
  insert into _results values ('withdraw: approval cleared and unpublished',
    exists (select 1 from public.donor_briefs where id = brief and approved_by is null and approved_version_id is null and not published));
  insert into _results values ('withdraw: withdrawn event keeps the approved version',
    (select count(*) from public.brief_approval_events where brief_id = brief and event = 'withdrawn' and version_id = ver and actor_id is null) = 1);

  result := public.brief_withdraw_approval(brief, null, null, null, 'E2E: again');
  insert into _results values ('withdraw: not approved -> no change, no event',
    not (result->>'revoked')::boolean
    and (select count(*) from public.brief_approval_events where brief_id = brief and event = 'withdrawn') = 1);

  perform public.brief_send_back(brief, ver, reviewer, 'E2E Reviewer', 'reviewer@example.test', 'E2E: please revise');
  insert into _results values ('send back: state and event recorded together',
    exists (select 1 from public.donor_briefs where id = brief and review_outcome = 'changes_requested' and review_note = 'E2E: please revise')
    and (select count(*) from public.brief_approval_events where brief_id = brief and event = 'changes_requested') = 1);

  -- The database's own checks.
  failed := false;
  begin perform public.brief_approve(brief, ver, hash, author, 'E2E Author', null);
  exception when others then failed := true; end;
  insert into _results values ('approve: author cannot approve own Brief', failed);

  failed := false;
  begin perform public.brief_approve(brief, ver, repeat('d', 64), reviewer, 'E2E Reviewer', null);
  exception when others then failed := true; end;
  insert into _results values ('approve: wrong hash refused', failed);
end $$;

-- Signed-in and anonymous sessions cannot call the functions.
insert into _results
select 'authenticated cannot execute ' || f,
       not has_function_privilege('authenticated', f, 'execute')
from unnest(array[
  'public.brief_approve(uuid, uuid, text, uuid, text, text)',
  'public.brief_send_back(uuid, uuid, uuid, text, text, text)',
  'public.brief_withdraw_approval(uuid, uuid, text, text, text)'
]) f;
insert into _results
select 'anon cannot execute ' || f,
       not has_function_privilege('anon', f, 'execute')
from unnest(array[
  'public.brief_approve(uuid, uuid, text, uuid, text, text)',
  'public.brief_send_back(uuid, uuid, uuid, text, text, text)',
  'public.brief_withdraw_approval(uuid, uuid, text, text, text)'
]) f;
insert into _results
select 'service_role can execute ' || f,
       has_function_privilege('service_role', f, 'execute')
from unnest(array[
  'public.brief_approve(uuid, uuid, text, uuid, text, text)',
  'public.brief_send_back(uuid, uuid, uuid, text, text, text)',
  'public.brief_withdraw_approval(uuid, uuid, text, text, text)'
]) f;

select check_name || '|' || case when ok then 'PASS' else 'FAIL' end from _results;
select case when bool_and(ok) then 'ALL PASS' else 'SOME FAILED' end from _results;

rollback;
