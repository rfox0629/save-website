-- Conflicts of interest, and applications SAVE declines (USA-378).
--
-- What it does:
--   1. A declared conflict covers the ministry, on every application it makes,
--      and closes the assessment to that person: its documents, answers, notes,
--      scores, checks, Voice Alignment, drafts and history. Every staff policy
--      on those records says so, and the function that records the opening of a
--      document refuses first. They still see that the application exists, and
--      can hand it to a colleague or take a Brief down.
--   2. Staff can declare a conflict at any time, without starting an action.
--   3. A Brief is published, and read, only for an application SAVE completed.
--      A declined one publishes nothing, and declining takes a published Brief
--      down in the same transaction. A completed assessment keeps every level,
--      Not Recommended included.
--
-- A ministry's own account is not staff, so nothing here changes what a ministry
-- reads or writes in its portal, whoever holds that account.
--
-- Non-destructive: functions, policies, two widened constraints and a trigger.
-- No row is changed. Idempotent.
--
-- Deploy order: after 20261231120000_donor_access_and_validity, and before the
-- app code that calls staff_conflicts. The app code already deployed keeps
-- working.

-- 1. Who has a conflict ----------------------------------------------------------

-- A tie is to the ministry, so a declaration on one of its applications counts
-- on all of them. It stands whatever that person declares later.
create or replace function app_private.has_declared_conflict(
  p_application_id uuid,
  p_person_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.applications a
      join public.applications same on same.organization_id = a.organization_id
      join public.assessment_declarations d on d.application_id = same.id
     where a.id = p_application_id
       and d.declarant_id = p_person_id
       and d.has_disqualifying_conflict
  )
$$;

-- For the policies: about the person asking, and nobody else.
create or replace function app_private.i_declared_conflict(p_application_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app_private.has_declared_conflict(p_application_id, (select auth.uid()))
$$;

-- Every application closed to this person, for the server's own checks.
create or replace function public.staff_conflicts(p_person_id uuid)
returns setof uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct same.id
    from public.assessment_declarations d
    join public.applications a on a.id = d.application_id
    join public.applications same on same.organization_id = a.organization_id
   where d.declarant_id = p_person_id
     and d.has_disqualifying_conflict
$$;

-- As in 20261230130000_atomic_assessment_changes, for the whole ministry.
create or replace function app_private.require_no_conflict(
  p_application_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if app_private.has_declared_conflict(p_application_id, p_actor_id) then
    raise exception using errcode = 'PT403',
      message = 'You declared a conflict of interest, so you cannot act on this assessment.';
  end if;
end;
$$;

-- As in 20261230130000_atomic_assessment_changes, for the whole ministry.
create or replace function public.application_assign_reviewer(
  p_application_id uuid,
  p_reviewer_id uuid,
  p_actor jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_application public.applications%rowtype;
  v_previous uuid;
  v_name text;
begin
  perform app_private.require_staff(p_actor);
  v_application := app_private.lock_assessment(p_application_id);

  select p.display_name into v_name
    from public.profiles p
   where p.id = p_reviewer_id
     and p.role in ('admin', 'reviewer')
     and p.deactivated_at is null;
  if not found then
    raise exception using errcode = 'PT400',
      message = 'Choose an active SAVE reviewer.';
  end if;
  if app_private.has_declared_conflict(p_application_id, p_reviewer_id) then
    raise exception using errcode = 'PT400',
      message = 'That reviewer has declared a conflict of interest on this assessment.';
  end if;

  select o.assigned_reviewer_id into v_previous
    from public.organizations o
   where o.id = v_application.organization_id
     for no key update;

  if v_previous is distinct from p_reviewer_id then
    update public.organizations set assigned_reviewer_id = p_reviewer_id
     where id = v_application.organization_id;

    perform app_private.record_staff_event(
      'reviewer_assigned', p_actor, p_application_id, null,
      jsonb_build_object('from', v_previous, 'to', p_reviewer_id),
      p_reviewer_id, v_name
    );
  end if;
end;
$$;

-- As in 20261230130000_atomic_assessment_changes, with one new rule: someone
-- with a declared conflict opens nothing.
create or replace function public.staff_record_access(
  p_application_id uuid,
  p_action text,
  p_details jsonb,
  p_actor jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform app_private.require_staff(p_actor);
  if p_action is null
     or p_action not in ('document_opened', 'voice_alignment_responses_viewed') then
    raise exception 'Unknown access event.';
  end if;
  perform app_private.require_no_conflict(p_application_id, (p_actor ->> 'id')::uuid);
  perform app_private.record_staff_event(p_action, p_actor, p_application_id, null, p_details);
end;
$$;

-- 2. What staff sessions read ------------------------------------------------------

-- The staff policy of every table that holds an assessment's material, with one
-- new condition. The queue (applications, organizations) stays readable.
do $$
declare
  p record;
  v_staff constant text := 'app_private.current_profile_role() = any (array[''admin''::text, ''reviewer''::text])';
begin
  for p in
    select * from (values
      ('brief_approval_events', 'Staff can read brief approval events'),
      ('brief_versions', 'Staff can read brief versions'),
      ('assessment_record_history', 'Staff can read assessment record history'),
      ('diligence_engagements', 'diligence_engagements_admin_reviewer_read_all'),
      ('documents', 'documents_admin_reviewer_read_all'),
      ('donor_briefs', 'donor_briefs_admin_reviewer_read_all'),
      ('external_checks', 'external_checks_admin_reviewer_read_all'),
      ('inquiry_events', 'inquiry_events_admin_reviewer_read_all'),
      ('inquiry_responses', 'inquiry_responses_admin_reviewer_read_all'),
      ('reviewer_notes', 'reviewer_notes_admin_reviewer_read_all'),
      ('risk_flags', 'risk_flags_admin_reviewer_read_all'),
      ('roadmap_items', 'roadmap_items_admin_reviewer_read_all'),
      ('scores', 'scores_admin_reviewer_read_all'),
      ('vetting_responses', 'vetting_responses_admin_reviewer_read_all'),
      ('voice_alignment_requests', 'voice_alignment_requests_admin_reviewer_read_all'),
      ('voice_alignment_summaries', 'voice_alignment_summaries_admin_reviewer_read_all')
    ) t(table_name, policy_name)
  loop
    execute format(
      'alter policy %I on public.%I using (%s and not app_private.i_declared_conflict(application_id))',
      p.policy_name, p.table_name, v_staff
    );
  end loop;
end $$;

alter policy "score_components_admin_reviewer_read_all" on public.score_components
  using (
    app_private.current_profile_role() = any (array['admin'::text, 'reviewer'::text])
    and exists (
      select 1 from public.scores s
       where s.id = score_components.score_id
         and not app_private.i_declared_conflict(s.application_id)
    )
  );

-- Everyone keeps sight of what they declared themselves.
alter policy "Staff can read assessment declarations" on public.assessment_declarations
  using (
    app_private.current_profile_role() = any (array['admin'::text, 'reviewer'::text])
    and (
      declarant_id = (select auth.uid())
      or not app_private.i_declared_conflict(application_id)
    )
  );

alter policy "Staff can read staff audit events" on public.staff_audit_events
  using (
    (
      app_private.current_profile_role() = 'admin'::text
      or (app_private.current_profile_role() = 'reviewer'::text and application_id is not null)
    )
    and (application_id is null or not app_private.i_declared_conflict(application_id))
  );

-- 3. Declaring at any time -----------------------------------------------------------

alter table public.assessment_declarations
  drop constraint if exists assessment_declarations_role_check;
alter table public.assessment_declarations
  add constraint assessment_declarations_role_check check (
    role in ('assessment_lead', 'brief_author', 'second_reviewer', 'staff_member')
  );

alter table public.assessment_declarations
  drop constraint if exists assessment_declarations_stage_check;
alter table public.assessment_declarations
  add constraint assessment_declarations_stage_check check (
    stage in (
      'inquiry_approval',
      'formal_decision',
      'publication',
      'brief_authoring',
      'brief_approval',
      'brief_send_back',
      'stepping_aside'
    )
  );

-- 4. Declined applications ------------------------------------------------------------

-- As in 20261231120000_donor_access_and_validity, with one new rule: SAVE
-- completed the assessment.
create or replace function app_private.briefs_in_force()
returns table (
  slug text,
  published_at timestamptz,
  in_library boolean,
  document jsonb,
  content_hash text,
  validity jsonb
)
language sql
stable
set search_path = ''
as $$
  select b.slug, b.published_at, coalesce(o.library_visible, false), v.content, v.content_hash,
         jsonb_build_object(
           'assessedOn', d.assessed_on,
           'nextReviewOn', d.next_review_on,
           'status', d.status
         )
    from public.donor_briefs b
    join public.applications a on a.id = b.application_id
    join public.organizations o on o.id = a.organization_id
    join public.brief_versions v on v.id = b.approved_version_id and v.brief_id = b.id
    cross join lateral app_private.assessment_validity(
      a.decision_date, app_private.utc_today()
    ) d
   where b.published
     and b.slug is not null
     and b.approved_by is not null
     and b.review_outcome = 'approved'
     and a.decision = 'approved'
     and a.evidence_reopened_at is null
     and d.status in ('current', 'review_due')
$$;

-- As in 20261231120000_donor_access_and_validity, with one new rule: SAVE did
-- not decline the application.
create or replace function public.brief_set_published(
  p_application_id uuid,
  p_published boolean,
  p_approved_at timestamptz,
  p_reason text,
  p_declaration jsonb,
  p_plan jsonb,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor);
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_brief public.donor_briefs%rowtype;
  v_version public.brief_versions%rowtype;
begin
  select * into v_brief from public.donor_briefs where application_id = p_application_id;
  if not found then
    raise exception using errcode = 'PT404',
      message = 'No donor brief exists for this application yet.';
  end if;

  if v_brief.published = p_published then
    return jsonb_build_object('published', p_published, 'slug', v_brief.slug);
  end if;

  if p_published then
    perform app_private.require_no_conflict(p_application_id, v_actor_id);
    v_version := app_private.require_standing_approval(
      v_application, v_brief, p_approved_at, p_plan
    );

    if v_application.decision is null then
      raise exception using errcode = 'PT400',
        message = 'SAVE has not recorded a formal assessment decision for this application yet.';
    end if;
    if v_application.decision <> 'approved' then
      raise exception using errcode = 'PT400',
        message = 'SAVE declined this application, so no Brief about this ministry is published.';
    end if;
    if v_application.evidence_reopened_at is not null then
      raise exception using errcode = 'PT400',
        message = 'Evidence collection is open. Close it, or record a new decision, before publishing.';
    end if;
    if (app_private.assessment_validity(
         v_application.decision_date, app_private.utc_today()
       )).status = 'expired' then
      raise exception using errcode = 'PT400',
        message = 'This assessment is out of date: SAVE''s decision is more than twelve months and ninety days old. Reassess the ministry and record a new decision before publishing.';
    end if;
    if v_actor_id in (v_brief.approved_by, v_brief.approved_actor_id) then
      raise exception using errcode = 'PT403',
        message = 'The reviewer who approved this brief cannot also be the one who publishes it.';
    end if;

    perform app_private.record_clear_declaration(
      v_application, 'assessment_lead', 'publication', v_version.id, p_declaration, p_actor
    );
  end if;

  update public.donor_briefs set
    published = p_published,
    published_at = case when p_published then now() end
  where id = v_brief.id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    (v_brief.id, p_application_id, v_brief.approved_version_id,
     case when p_published then 'published' else 'unpublished' end,
     v_actor_id, p_actor ->> 'name', p_actor ->> 'email',
     nullif(btrim(coalesce(p_reason, '')), ''));

  return jsonb_build_object('published', p_published, 'slug', v_brief.slug);
end;
$$;

-- As in 20261231120000_donor_access_and_validity, with one new rule: declining
-- takes a published Brief down.
create or replace function public.assessment_decide(
  p_application_id uuid,
  p_decision text,
  p_notes text,
  p_approved_at timestamptz,
  p_declaration jsonb,
  p_plan jsonb,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor, true);
  v_notes text := app_private.require_reason(p_notes, 'A decision');
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_brief public.donor_briefs%rowtype;
  v_version public.brief_versions%rowtype;
  v_takes_down boolean;
begin
  if p_decision is null or p_decision not in ('approved', 'declined') then
    raise exception using errcode = 'PT400',
      message = 'A SAVE decision must be either approved or declined.';
  end if;
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_brief from public.donor_briefs where application_id = p_application_id;
  v_version := app_private.require_standing_approval(
    v_application, v_brief, p_approved_at, p_plan
  );

  -- A decision starts the twelve months again, so a new one rests on a new
  -- approval, never on the one the last decision already rested on.
  if v_application.decision is not null
     and v_brief.approved_at <= v_application.decision_date then
    raise exception using errcode = 'PT400',
      message = 'SAVE has already decided on this approval. To reassess the ministry, reopen evidence collection and have a second reviewer approve the Brief again.';
  end if;

  perform app_private.record_clear_declaration(
    v_application, 'assessment_lead', 'formal_decision', v_version.id, p_declaration, p_actor
  );

  -- Nothing is published about a ministry SAVE declined. The approval, and the
  -- version it was given to, stay on record as what the decision rested on.
  v_takes_down := p_decision = 'declined' and v_brief.published;
  if v_takes_down then
    update public.donor_briefs set published = false, published_at = null
     where id = v_brief.id;
    insert into public.brief_approval_events
      (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
    values
      (v_brief.id, p_application_id, v_version.id, 'unpublished',
       v_actor_id, p_actor ->> 'name', p_actor ->> 'email', 'SAVE declined the application.');
  end if;

  -- The status follows the decision rather than standing in for it, and
  -- uploads close with it.
  update public.applications set
    decision = p_decision,
    decision_date = now(),
    decision_made_by = v_actor_id,
    decision_notes = v_notes,
    decision_actor_id = v_actor_id,
    decision_actor_name = p_actor ->> 'name',
    decision_actor_email = p_actor ->> 'email',
    evidence_reopened_at = null,
    status = p_decision
  where id = p_application_id;

  perform app_private.record_staff_event(
    'decision_recorded', p_actor, p_application_id, v_notes,
    jsonb_build_object(
      'decision', p_decision,
      'brief_version_id', v_version.id,
      'brief_version', v_version.version,
      'basis', public.brief_approval_basis(p_application_id),
      'brief_taken_down', v_takes_down,
      'previous', case when v_application.decision is not null then jsonb_build_object(
        'decision', v_application.decision,
        'date', v_application.decision_date,
        'notes', v_application.decision_notes,
        'by', v_application.decision_actor_name
      ) end
    )
  );

  return jsonb_build_object('decision', p_decision);
end;
$$;

-- Whatever writes it, a Brief is not published for a declined application.
create or replace function app_private.guard_published_brief()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.applications a
     where a.id = new.application_id
       and (a.decision = 'declined' or a.status in ('declined', 'inquiry_rejected'))
  ) then
    raise exception using errcode = 'PT400',
      message = 'SAVE declined this application, so no Brief about this ministry is published.';
  end if;
  return new;
end;
$$;

drop trigger if exists donor_briefs_guard_published on public.donor_briefs;
create trigger donor_briefs_guard_published
  before insert or update on public.donor_briefs
  for each row when (new.published)
  execute function app_private.guard_published_brief();

-- 5. Grants ------------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname = 'public' and p.proname in (
             'staff_conflicts', 'application_assign_reviewer', 'staff_record_access',
             'brief_set_published', 'assessment_decide'
           ))
        or (n.nspname = 'app_private' and p.proname in (
             'has_declared_conflict', 'i_declared_conflict', 'require_no_conflict',
             'briefs_in_force', 'guard_published_brief'
           ))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

grant execute on function app_private.i_declared_conflict(uuid) to authenticated;
