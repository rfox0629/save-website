-- Database test: Voice Alignment updates and Brief edits withdraw approval
-- atomically, and an approval must name the latest version (USA-380).
--
-- Run against a LOCAL Supabase stack only (it writes fictional fixture rows
-- and rolls them back):
--   psql postgresql://postgres:postgres@127.0.0.1:54322/postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/va-atomic-latest-version.test.sql
--
-- Covers: a simulated history-write failure (a temporary trigger makes every
-- insert into brief_approval_events fail) for both new functions; the status-
-- unchanged path; withdrawal and unpublishing when the status changes or an
-- edit makes a newer version; refusal of a stale build; refusal of fields an
-- edit may not touch; approve refusing a version that is not the latest; and
-- that signed-in sessions cannot call the functions. The concurrent paths are
-- exercised with two real connections by concurrency-brief-race.sh.

begin;

create temp table _results (check_name text, ok boolean);

do $$
declare
  org uuid;
  app uuid;
  brief uuid;
  v1 uuid;
  v_latest uuid;
  before_row text;
  after_row text;
  n_versions int;
  n_events int;
  failed boolean;
  msg text;
  result jsonb;
  author uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  h1 text := repeat('1', 64);
  h2 text := repeat('2', 64);
  h3 text := repeat('3', 64);
  h4 text := repeat('4', 64);
  doc jsonb := '{"fixture": "E2E fixture document"}';
  fixture_summary jsonb := '{"fixture": "E2E fixture synthesis"}';
begin
  insert into auth.users (id, email, aud, role) values
    (author, 'e2e-author-380@example.test', 'authenticated', 'authenticated'),
    (reviewer, 'e2e-reviewer-380@example.test', 'authenticated', 'authenticated');
  insert into public.organizations (legal_name)
    values ('E2E fixture: USA-380 Test Ministry') returning id into org;
  insert into public.applications (organization_id)
    values (org) returning id into app;
  insert into public.donor_briefs (application_id, generated_at, generated_by, generated_actor_id, headline, slug)
    values (app, now(), author, author, 'E2E fixture headline', 'e2e-fixture-380') returning id into brief;
  insert into public.brief_versions (brief_id, application_id, version, content, content_hash)
    values (brief, app, 1, doc, h1) returning id into v1;
  insert into public.voice_alignment_summaries (application_id, organization_id, summary, status)
    values (app, org, fixture_summary, 'aligned');
  -- Approved and published on version 1 (set directly: this is the state
  -- under test, not the approval path).
  update public.donor_briefs
     set approved_by = reviewer, approved_at = now(), approved_version_id = v1,
         review_outcome = 'approved', published = true, published_at = now()
   where id = brief;

  create function pg_temp.fail_history_write() returns trigger
    language plpgsql as $f$
    begin raise exception 'E2E: simulated history-write failure'; end $f$;

  -- 1. Voice Alignment: status changes, history write fails -> nothing saved.
  create trigger e2e_fail_history_write before insert on public.brief_approval_events
    for each row execute function pg_temp.fail_history_write();
  select to_jsonb(b)::text into before_row from public.donor_briefs b where id = brief;
  failed := false;
  begin
    perform public.voice_alignment_record_summary(app, '{"fixture": "new"}', 'misaligned', brief, v1, doc, h2);
  exception when others then failed := true;
  end;
  select to_jsonb(b)::text into after_row from public.donor_briefs b where id = brief;
  insert into _results values ('VA: failed history write raises', failed);
  insert into _results values ('VA: Brief still approved and published after failure', before_row = after_row);
  insert into _results values ('VA: synthesis NOT saved after failure',
    (select status = 'aligned' and summary = '{"fixture": "E2E fixture synthesis"}'::jsonb from public.voice_alignment_summaries where application_id = app));
  insert into _results values ('VA: no version recorded after failure',
    (select count(*) from public.brief_versions where brief_id = brief) = 1);

  -- 2. Edit: history write fails -> nothing saved.
  failed := false;
  begin
    perform public.brief_save_edit(brief, v1, '{"headline": "E2E edited", "published": false}', doc, h2,
      'donor-facing content changed (headline)', author, 'E2E Author', null);
  exception when others then failed := true;
  end;
  select to_jsonb(b)::text into after_row from public.donor_briefs b where id = brief;
  insert into _results values ('edit: failed history write raises', failed);
  insert into _results values ('edit: Brief wording, approval and publication unchanged after failure', before_row = after_row);
  insert into _results values ('edit: no version recorded after failure',
    (select count(*) from public.brief_versions where brief_id = brief) = 1);
  drop trigger e2e_fail_history_write on public.brief_approval_events;

  -- 3. Voice Alignment: same status, same document -> approval stands.
  result := public.voice_alignment_record_summary(app, '{"fixture": "same status"}', 'aligned', brief, v1, doc, h1);
  insert into _results values ('VA same status: not revoked, no version',
    not (result->>'revoked')::boolean and not (result->>'status_changed')::boolean
    and (select count(*) from public.brief_versions where brief_id = brief) = 1
    and exists (select 1 from public.donor_briefs where id = brief and approved_version_id = v1 and published));
  insert into _results values ('VA same status: synthesis saved',
    (select summary = '{"fixture": "same status"}'::jsonb from public.voice_alignment_summaries where application_id = app));

  -- 4. Voice Alignment: stale build (expected version is not the latest) -> refused.
  insert into public.brief_versions (brief_id, application_id, version, content, content_hash)
    values (brief, app, 2, doc, h3) returning id into v_latest;
  failed := false; msg := null;
  begin
    perform public.voice_alignment_record_summary(app, '{"fixture": "stale"}', 'misaligned', brief, v1, doc, h2);
  exception when others then failed := true; msg := sqlerrm;
  end;
  insert into _results values ('VA stale build: refused as a change', failed and msg like 'The Brief changed while%');
  insert into _results values ('VA stale build: synthesis NOT saved',
    (select status = 'aligned' from public.voice_alignment_summaries where application_id = app));

  -- 5. Approve refuses a version that is not the latest (v1 while v2 exists).
  update public.donor_briefs set approved_by = null, approved_at = null, approved_version_id = null,
    review_outcome = null, published = false, published_at = null where id = brief;
  failed := false; msg := null;
  begin
    perform public.brief_approve(brief, v1, h1, reviewer, 'E2E Reviewer', null);
  exception when others then failed := true; msg := sqlerrm;
  end;
  insert into _results values ('approve: older version refused', failed and msg = 'The Brief changed while it was being reviewed.');
  insert into _results values ('approve: nothing approved, no event',
    exists (select 1 from public.donor_briefs where id = brief and approved_by is null)
    and (select count(*) from public.brief_approval_events where brief_id = brief) = 0);

  perform public.brief_approve(brief, v_latest, h3, reviewer, 'E2E Reviewer', null);
  insert into _results values ('approve: latest version approved',
    exists (select 1 from public.donor_briefs where id = brief and approved_version_id = v_latest));
  update public.donor_briefs set published = true, published_at = now() where id = brief;

  -- 6. Voice Alignment: status changes on an approved, published Brief.
  result := public.voice_alignment_record_summary(app, '{"fixture": "changed"}', 'misaligned', brief, v_latest, doc, h4);
  insert into _results values ('VA status change: revoked and was published',
    (result->>'revoked')::boolean and (result->>'was_published')::boolean and (result->>'status_changed')::boolean);
  insert into _results values ('VA status change: Brief unapproved and unpublished',
    exists (select 1 from public.donor_briefs where id = brief and approved_by is null and approved_version_id is null and not published));
  insert into _results values ('VA status change: withdrawn event names the approved version',
    (select count(*) from public.brief_approval_events where brief_id = brief and event = 'withdrawn' and version_id = v_latest
       and reason = 'the Voice Alignment status changed (aligned to misaligned)') = 1);
  insert into _results values ('VA status change: new version recorded with the new status',
    (select count(*) from public.brief_versions where brief_id = brief and version = 3 and content_hash = h4) = 1);
  insert into _results values ('VA status change: synthesis saved',
    (select status = 'misaligned' from public.voice_alignment_summaries where application_id = app));
  select id into v_latest from public.brief_versions where brief_id = brief and version = 3;

  -- 7. Edit: refused fields.
  failed := false;
  begin
    perform public.brief_save_edit(brief, v_latest, '{"approved_by": null}', doc, h4, 'E2E', author, null, null);
  exception when others then failed := true;
  end;
  insert into _results values ('edit: approval fields cannot be set through an edit', failed);

  -- 8. Edit: stale build refused.
  failed := false; msg := null;
  begin
    perform public.brief_save_edit(brief, v1, '{"headline": "E2E stale"}', doc, h2, 'E2E', author, null, null);
  exception when others then failed := true; msg := sqlerrm;
  end;
  insert into _results values ('edit: stale build refused, nothing saved',
    failed and msg like 'The Brief changed while%'
    and exists (select 1 from public.donor_briefs where id = brief and headline = 'E2E fixture headline'));

  -- 9. Re-approve version 3, publish, then a no-op save keeps the approval.
  perform public.brief_approve(brief, v_latest, h4, reviewer, 'E2E Reviewer', null);
  update public.donor_briefs set published = true, published_at = now() where id = brief;
  result := public.brief_save_edit(brief, v_latest, '{"published": true}', doc, h4,
    'the record around the Brief changed since its last version', author, null, null);
  insert into _results values ('edit no-op: approval and publication stand, no version',
    not (result->>'revoked')::boolean and not (result->>'version_created')::boolean
    and exists (select 1 from public.donor_briefs where id = brief and approved_version_id = v_latest and published));

  -- 10. Material edit of the approved, published Brief.
  select count(*) into n_events from public.brief_approval_events where brief_id = brief;
  result := public.brief_save_edit(brief, v_latest, '{"headline": "E2E edited headline", "published": false, "published_at": null}',
    '{"fixture": "edited"}', h2, 'donor-facing content changed (headline)', author, 'E2E Author', null);
  insert into _results values ('edit: revoked and reports it was published',
    (result->>'revoked')::boolean and (result->>'was_published')::boolean and (result->>'version_created')::boolean);
  insert into _results values ('edit: wording saved, approval cleared, unpublished',
    exists (select 1 from public.donor_briefs where id = brief and headline = 'E2E edited headline'
              and approved_by is null and approved_version_id is null and not published));
  insert into _results values ('edit: version 4 recorded with the author',
    (select count(*) from public.brief_versions where brief_id = brief and version = 4 and content_hash = h2 and created_by = author) = 1);
  insert into _results values ('edit: exactly one withdrawn event, naming version 3',
    (select count(*) from public.brief_approval_events where brief_id = brief) = n_events + 1
    and exists (select 1 from public.brief_approval_events where brief_id = brief and event = 'withdrawn'
                  and version_id = v_latest and reason = 'donor-facing content changed (headline)'));

  -- 11. Edit on an approval that already lost the race: the Brief was
  -- approved on version 4, but a version 5 was recorded meanwhile (e.g. by the
  -- approve route's own snapshot); the next save withdraws the stale approval.
  select id into v_latest from public.brief_versions where brief_id = brief and version = 4;
  perform public.brief_approve(brief, v_latest, h2, reviewer, 'E2E Reviewer', null);
  insert into public.brief_versions (brief_id, application_id, version, content, content_hash)
    values (brief, app, 5, doc, h3) returning id into v_latest;
  result := public.brief_save_edit(brief, v_latest, '{}', doc, h3, 'the record around the Brief changed since its last version', author, null, null);
  insert into _results values ('edit: approval naming an older version is withdrawn',
    (result->>'revoked')::boolean and not (result->>'version_created')::boolean
    and exists (select 1 from public.donor_briefs where id = brief and approved_by is null));

  -- 12. No Brief yet: the synthesis is saved, nothing else.
  insert into public.applications (organization_id) values (org) returning id into app;
  result := public.voice_alignment_record_summary(app, fixture_summary, 'partially_aligned', null, null, null, null);
  insert into _results values ('VA without a Brief: saved, nothing revoked',
    not (result->>'revoked')::boolean and (result->>'status_changed')::boolean
    and (select status = 'partially_aligned' from public.voice_alignment_summaries where application_id = app));
  failed := false;
  begin
    perform public.voice_alignment_record_summary(app, fixture_summary, 'not_a_status', null, null, null, null);
  exception when others then failed := true;
  end;
  insert into _results values ('VA: unknown status refused', failed);
end $$;

-- Signed-in and anonymous sessions cannot call the functions.
insert into _results
select r || ' cannot execute ' || f, not has_function_privilege(r, f, 'execute')
from unnest(array['anon', 'authenticated']) r,
     unnest(array[
       'public.brief_approve(uuid, uuid, text, uuid, text, text)',
       'public.brief_save_edit(uuid, uuid, jsonb, jsonb, text, text, uuid, text, text)',
       'public.voice_alignment_record_summary(uuid, jsonb, text, uuid, uuid, jsonb, text)'
     ]) f;
insert into _results
select 'service_role can execute ' || f, has_function_privilege('service_role', f, 'execute')
from unnest(array[
  'public.brief_approve(uuid, uuid, text, uuid, text, text)',
  'public.brief_save_edit(uuid, uuid, jsonb, jsonb, text, text, uuid, text, text)',
  'public.voice_alignment_record_summary(uuid, jsonb, text, uuid, uuid, jsonb, text)'
]) f;
insert into _results
select 'functions run as the caller (security invoker), empty search_path',
  bool_and(not prosecdef and proconfig @> array['search_path=""'])
from pg_proc where proname in ('brief_approve', 'brief_save_edit', 'voice_alignment_record_summary');

select check_name || '|' || case when ok then 'PASS' else 'FAIL' end from _results;
select case when bool_and(ok) then 'ALL PASS' else 'SOME FAILED' end || ' (' || count(*) || ' checks)' from _results;

rollback;
