-- Who reads a SAVE Brief, and for how long it stands (USA-385: M-12, M-5).
--
-- What it does:
--   1. Validity. SAVE's decision is current for twelve months. For the next
--      ninety days it is due for review, and after that it is out of date and
--      donors no longer see it. All of it is worked out from the decision date
--      whenever a Brief is read: nothing is stored and nothing is scheduled.
--   2. Public summary. brief_public_summary: anyone may call it. It returns the
--      approved summary fields and nothing else.
--   3. Full Brief. brief_full and brief_library: only a signed-in donor or
--      active SAVE staff.
--      All three read the approved, published version alone, and find nothing
--      for a Brief that is a draft, withdrawn, unpublished or out of date.
--   4. A material change. assessment_report_material_change withdraws the
--      approval, takes the Brief down and reopens the assessment, with a reason,
--      in one transaction.
--   5. An assessment that is out of date cannot be published, and a new decision
--      needs a new approval: neither can be used to restart the twelve months
--      without reassessing the ministry.
--
-- Why these functions run as their owner (security definer), unlike every other
-- one here: a visitor and a donor have no rights on any table, and must not be
-- given them. Each function decides for itself who is asking and names every
-- field it returns.
--
-- Non-destructive: functions and two widened constraints. No row is changed.
-- Idempotent.
--
-- Deploy order: after 20261230160000_organization_staff_fields, and before the
-- app code that reads through these functions. The app code already deployed
-- keeps working.

-- 1. Validity ------------------------------------------------------------------

do $$
begin
  if to_regtype('app_private.assessment_validity_result') is null then
    create type app_private.assessment_validity_result as (
      assessed_on date,
      next_review_on date,
      -- The first day donors no longer see it.
      withdrawn_on date,
      status text
    );
  end if;
end $$;

create or replace function app_private.utc_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'utc')::date
$$;

-- The same rule as lib/validity.ts, which only displays it; tests hold the two
-- together. p_today is a parameter so that the rule can be tested.
create or replace function app_private.assessment_validity(
  p_decision_date timestamptz,
  p_today date
)
returns app_private.assessment_validity_result
language sql
immutable
set search_path = ''
as $$
  select row(
    d.assessed_on, d.next_review_on, d.next_review_on + 90,
    case
      when d.assessed_on is null then null
      when p_today < d.next_review_on then 'current'
      when p_today < d.next_review_on + 90 then 'review_due'
      else 'expired'
    end
  )::app_private.assessment_validity_result
  from (
    select a.assessed_on, (a.assessed_on + interval '12 months')::date as next_review_on
      from (select (p_decision_date at time zone 'utc')::date as assessed_on) a
  ) d
$$;

-- 2. What donors can read --------------------------------------------------------

-- The one definition of a Brief that is in force: published, approved by a
-- second reviewer, decided, not reopened, within its validity, and read from
-- the version that was approved.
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
     and a.decision is not null
     and a.evidence_reopened_at is null
     and d.status in ('current', 'review_due')
$$;

create or replace function app_private.require_brief_reader()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
     where p.id = auth.uid()
       and p.deactivated_at is null
       and p.role in ('donor', 'admin', 'reviewer')
  ) then
    raise exception using errcode = 'PT403',
      message = 'The full SAVE Brief is for registered donors.';
  end if;
end;
$$;

-- What anyone may read. The areas for donor awareness are counted, with the
-- first in full, so a summary never shows only the positives. Voice Alignment,
-- the results of the external checks and the diligence record are named as part
-- of the full Brief, never shown.
create or replace function public.brief_public_summary(p_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'slug', b.slug,
    'validity', b.validity,
    'organization', jsonb_build_object(
      'name', b.document #> '{organization,name}',
      'location', b.document #> '{organization,location}',
      'founded', b.document #> '{organization,founded}',
      'focus', b.document #> '{organization,focus}'
    ),
    'headline', b.document -> 'headline',
    'summary', b.document -> 'summary',
    'recommendation', jsonb_build_object(
      'level', b.document #> '{recommendation,level}',
      'rationale', b.document #> '{recommendation,rationale}'
    ),
    'commendations', b.document -> 'commendations',
    'cautions', jsonb_build_object(
      'count', jsonb_array_length(b.document -> 'cautions'),
      'first', b.document #> '{cautions,0}'
    ),
    'includesVoiceAlignment', coalesce(b.document ->> 'voiceAlignment', '') <> '',
    'checksRun', coalesce((
      select jsonb_agg(r.value -> 'label' order by r.n)
        from jsonb_array_elements(b.document #> '{externalChecks,rows}')
             with ordinality r(value, n)
       where r.value ->> 'result' <> 'Not performed'
    ), '[]'::jsonb),
    'about', b.document -> 'about'
  )
  from app_private.briefs_in_force() b
  where b.slug = p_slug
$$;

-- The approved version exactly as the second reviewer approved it, with its
-- hash, so that the server can check it before showing it. Null when there is
-- none in force.
create or replace function public.brief_full(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_brief_reader();

  return (
    select jsonb_build_object(
      'slug', b.slug, 'validity', b.validity,
      'document', b.document, 'contentHash', b.content_hash
    )
    from app_private.briefs_in_force() b
    where b.slug = p_slug
  );
end;
$$;

-- The same, for every ministry staff have listed in the donor library.
create or replace function public.brief_library()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform app_private.require_brief_reader();

  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'slug', b.slug, 'validity', b.validity,
      'document', b.document, 'contentHash', b.content_hash
    ) order by b.published_at desc, b.slug), '[]'::jsonb)
    from app_private.briefs_in_force() b
    where b.in_library
  );
end;
$$;

-- 3. A material change -----------------------------------------------------------

alter table public.staff_audit_events
  drop constraint if exists staff_audit_events_action_check;
alter table public.staff_audit_events
  add constraint staff_audit_events_action_check check (action in (
    'status_changed',
    'reviewer_assigned',
    'decision_recorded',
    'evidence_reopened',
    'evidence_closed',
    'material_change_reported',
    'score_overridden',
    'evaluation_recorded',
    'external_check_saved',
    'risk_flag_resolved',
    'document_reviewed',
    'document_review_cleared',
    'document_opened',
    'engagement_added',
    'engagement_updated',
    'relational_exception_set',
    'relational_exception_cleared',
    'voice_alignment_status_confirmed',
    'voice_alignment_responses_viewed',
    'preview_link_created',
    'preview_link_revoked',
    'staff_invited',
    'staff_role_changed',
    'staff_deactivated',
    'staff_reactivated',
    'staff_mfa_enrolled',
    'staff_mfa_removed',
    'staff_mfa_reset_requested',
    'staff_mfa_reset',
    'staff_confidentiality_acknowledged'
  ));

alter table public.staff_audit_events
  drop constraint if exists staff_audit_events_reason_check;
alter table public.staff_audit_events
  add constraint staff_audit_events_reason_check check (
    action not in (
      'decision_recorded',
      'evidence_reopened',
      'evidence_closed',
      'material_change_reported',
      'score_overridden',
      'risk_flag_resolved',
      'relational_exception_set',
      'relational_exception_cleared',
      'staff_role_changed',
      'staff_deactivated',
      'staff_reactivated',
      'staff_mfa_reset_requested'
    )
    or length(btrim(coalesce(reason, ''))) >= 10
  );

-- SAVE has learned something that may change its assessment. The Brief comes
-- down at once and its approval is withdrawn; the assessment is open again, so
-- it returns only once a second reviewer approves what the record then says.
-- The decision, the approved version and the ministry's record stay as they are.
create or replace function public.assessment_report_material_change(
  p_application_id uuid,
  p_reason text,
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
  v_reason text := app_private.require_reason(p_reason, 'A material change');
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_brief public.donor_briefs%rowtype;
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_brief from public.donor_briefs where application_id = p_application_id;
  if v_brief.approved_by is null then
    raise exception using errcode = 'PT409',
      message = 'This Brief has no approval to withdraw, and donors cannot see it.';
  end if;

  if v_application.decision is not null and v_application.evidence_reopened_at is null then
    update public.applications set evidence_reopened_at = now() where id = p_application_id;
  end if;

  perform app_private.record_staff_event(
    'material_change_reported', p_actor, p_application_id, v_reason,
    jsonb_build_object(
      'decision', v_application.decision,
      'decision_date', v_application.decision_date,
      'approved_version_id', v_brief.approved_version_id,
      'was_published', coalesce(v_brief.published, false)
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true, 'a material change was reported: ' || v_reason, p_actor
  );
end;
$$;

-- 4. The twelve months cannot be restarted without a reassessment ----------------

-- As in 20261230130000_atomic_assessment_changes, with one new rule: an
-- assessment that is out of date is not published.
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

-- As in 20261230130000_atomic_assessment_changes, with one new rule: a new
-- decision needs an approval given since the last one.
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

-- 5. Grants ----------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname = 'public' and p.proname in (
             'brief_public_summary', 'brief_full', 'brief_library',
             'assessment_report_material_change', 'brief_set_published', 'assessment_decide'
           ))
        or (n.nspname = 'app_private' and p.proname in (
             'utc_today', 'assessment_validity', 'briefs_in_force', 'require_brief_reader'
           ))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

grant execute on function public.brief_public_summary(text) to anon, authenticated;
grant execute on function public.brief_full(text) to authenticated;
grant execute on function public.brief_library() to authenticated;
