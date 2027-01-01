-- Declining an application takes two people, and no Brief (USA-387).
--
-- Founder's direction, December 31, 2026: SAVE may decline an application once
-- the Complete Application is in, without producing a full Brief. It takes
-- written reasons and a second, independent reviewer's approval. The ministry is
-- told privately, and nothing is published.
--
-- What it does:
--   1. decline_proposals: who proposed a decline, the reasons the ministry will
--      read, the record as it then stood, and who approved it, sent it back or
--      withdrew it. A proposal is never rewritten or removed, and the table
--      itself refuses one approved by the person who proposed it.
--   2. Functions to propose, approve, send back and withdraw. Approving is what
--      declines the application, in one transaction. It is refused if the
--      application changed since the proposal, or if the person who proposed it
--      has since declared a conflict or left: it must then be proposed again.
--      At least one of the two is an administrator, as a formal decision needs.
--   3. This is the only way to decline. assessment_decide now records completed
--      assessments only, every level of Brief included, Not Recommended too, and
--      waits while a decline is proposed.
--
-- Non-destructive: one new table, functions and widened constraints. No row is
-- changed: a decline already on record stands as it is. Idempotent.
--
-- Deploy order: after 20261231180000_conflict_access_and_declined_briefs, and
-- before the app code that calls these functions. The app code already deployed
-- keeps working, except that recording "Application declined" in its decision
-- form is refused with a message until the new code is live.

-- 1. Proposals --------------------------------------------------------------------

create table if not exists public.decline_proposals (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  -- The ministry reads these once the decline is approved.
  reasons text not null check (length(btrim(reasons)) between 10 and 2000),
  -- What the application was when this was proposed (decline_basis).
  basis jsonb not null,
  proposed_at timestamptz not null default now(),
  proposed_actor_id uuid not null,
  proposed_actor_name text,
  proposed_actor_email text,
  outcome text check (outcome in ('approved', 'sent_back', 'withdrawn', 'replaced')),
  outcome_at timestamptz,
  outcome_actor_id uuid,
  outcome_actor_name text,
  outcome_actor_email text,
  -- Why it was sent back. For staff only.
  outcome_note text,
  constraint decline_proposals_outcome_complete check (
    (outcome is null) = (outcome_at is null)
    and (outcome is null) = (outcome_actor_id is null)
  ),
  constraint decline_proposals_two_people check (
    outcome is null
    or outcome not in ('approved', 'sent_back')
    or outcome_actor_id <> proposed_actor_id
  )
);

comment on table public.decline_proposals is
  'Proposals to decline an application, and what a second person did with each. Permanent.';

create unique index if not exists decline_proposals_one_open
  on public.decline_proposals (application_id) where outcome is null;
create index if not exists decline_proposals_application_idx
  on public.decline_proposals (application_id, proposed_at desc);

-- What was proposed stays as it was, and an outcome is given once.
create or replace function app_private.guard_decline_proposal()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and old.outcome is null
     and new.outcome is not null
     and (to_jsonb(new) - array['outcome', 'outcome_at', 'outcome_actor_id',
                                'outcome_actor_name', 'outcome_actor_email', 'outcome_note'])
         = (to_jsonb(old) - array['outcome', 'outcome_at', 'outcome_actor_id',
                                  'outcome_actor_name', 'outcome_actor_email', 'outcome_note']) then
    return new;
  end if;

  raise exception 'decline_proposals is a permanent record and cannot be changed or deleted'
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists decline_proposals_guard on public.decline_proposals;
create trigger decline_proposals_guard
  before update or delete on public.decline_proposals
  for each row execute function app_private.guard_decline_proposal();
drop trigger if exists decline_proposals_no_truncate on public.decline_proposals;
create trigger decline_proposals_no_truncate
  before truncate on public.decline_proposals
  for each statement execute function app_private.refuse_history_change();

-- No session reads it: the server does, for staff. The policy is what would
-- apply if one were ever given the right to.
alter table public.decline_proposals enable row level security;
revoke all on table public.decline_proposals from public, anon, authenticated;
grant select, insert, update on table public.decline_proposals to service_role;

drop policy if exists "Staff can read decline proposals" on public.decline_proposals;
create policy "Staff can read decline proposals"
  on public.decline_proposals
  for select
  to authenticated
  using (
    app_private.current_profile_role() = any (array['admin'::text, 'reviewer'::text])
    and not app_private.i_declared_conflict(application_id)
  );

-- 2. History and declarations --------------------------------------------------------

-- As in 20261231120000_donor_access_and_validity, with the three new actions. The
-- decline itself is a decision_recorded.
alter table public.staff_audit_events
  drop constraint if exists staff_audit_events_action_check;
alter table public.staff_audit_events
  add constraint staff_audit_events_action_check check (action in (
    'status_changed',
    'reviewer_assigned',
    'decision_recorded',
    'decline_proposed',
    'decline_sent_back',
    'decline_withdrawn',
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
      'decline_proposed',
      'decline_sent_back',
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
      'decline_proposal',
      'decline_approval',
      'decline_send_back',
      'stepping_aside'
    )
  );

-- 3. What a proposal rests on -------------------------------------------------------------

-- What the ministry told SAVE and what SAVE found, so that a second person never
-- approves a decline of something else. Work that changes neither, such as a note
-- or a document marked reviewed, is left out: the second reviewer does it too.
create or replace function app_private.decline_basis(p_application_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'ministry', (
      select md5(jsonb_build_array(
               o.legal_name, o.dba_name, o.ein, o.year_founded, o.state_of_incorporation,
               o.entity_type, o.primary_focus, o.geographic_scope, o.countries, o.website_url
             )::text)
        from public.organizations o where o.id = a.organization_id
    ),
    'inquiry', (
      select md5(string_agg((to_jsonb(i) - 'updated_at')::text, '|' order by i.id))
        from public.inquiry_responses i where i.application_id = a.id
    ),
    'application', (
      select md5(string_agg((to_jsonb(v) - 'updated_at')::text, '|' order by v.id))
        from public.vetting_responses v where v.application_id = a.id
    ),
    'documents', coalesce((
      select jsonb_agg(d.id order by d.id)
        from public.documents d where d.application_id = a.id
    ), '[]'::jsonb),
    'score', (
      select jsonb_build_array(s.id, s.total_score, s.is_hard_stop)
        from public.scores s where s.application_id = a.id
       order by s.calculated_at desc, s.id desc
       limit 1
    ),
    'checks', coalesce((
      select jsonb_agg(jsonb_build_array(c.id, c.status) order by c.id)
        from public.external_checks c where c.application_id = a.id
    ), '[]'::jsonb),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_array(f.id, f.resolved) order by f.id)
        from public.risk_flags f where f.application_id = a.id
    ), '[]'::jsonb)
  )
  from public.applications a
  where a.id = p_application_id
$$;

-- Why an open proposal can no longer be approved by anyone. Null while it can.
create or replace function app_private.decline_proposal_problem(
  p_proposal public.decline_proposals
)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if app_private.has_declared_conflict(
       (p_proposal).application_id, (p_proposal).proposed_actor_id
     ) then
    return 'The person who proposed this has since declared a conflict of interest. Someone else has to propose it.';
  end if;
  if not exists (
    select 1 from public.profiles p
     where p.id = (p_proposal).proposed_actor_id
       and p.role in ('admin', 'reviewer')
       and p.deactivated_at is null
  ) then
    return 'The person who proposed this no longer works on SAVE assessments. Someone else has to propose it.';
  end if;
  if app_private.decline_basis((p_proposal).application_id)
     is distinct from (p_proposal).basis then
    return 'The application, or what SAVE found about it, changed after this was proposed. Read it again, and propose the decline again if it still stands.';
  end if;
  return null;
end;
$$;

-- For the staff page: the open proposal, whether it still stands, and whether an
-- administrator made it.
create or replace function public.decline_proposal_open(p_application_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'id', d.id,
    'reasons', d.reasons,
    'proposed_at', d.proposed_at,
    'proposed_by', jsonb_build_object(
      'id', d.proposed_actor_id, 'name', d.proposed_actor_name, 'email', d.proposed_actor_email
    ),
    'by_administrator', exists (
      select 1 from public.profiles p
       where p.id = d.proposed_actor_id and p.role = 'admin' and p.deactivated_at is null
    ),
    'problem', app_private.decline_proposal_problem(d)
  )
  from public.decline_proposals d
  where d.application_id = p_application_id and d.outcome is null
$$;

-- The open proposal the person acting was shown, locked.
create or replace function app_private.require_open_decline(
  p_application_id uuid,
  p_proposal_id uuid
)
returns public.decline_proposals
language plpgsql
set search_path = ''
as $$
declare
  v_proposal public.decline_proposals%rowtype;
begin
  select * into v_proposal
    from public.decline_proposals
   where application_id = p_application_id and outcome is null
     for update;
  if not found or v_proposal.id is distinct from p_proposal_id then
    raise exception using errcode = 'PT409',
      message = 'This proposal to decline is no longer open. Reload the page.';
  end if;
  return v_proposal;
end;
$$;

create or replace function app_private.close_decline(
  p_proposal public.decline_proposals,
  p_outcome text,
  p_note text,
  p_actor jsonb
)
returns void
language sql
set search_path = ''
as $$
  update public.decline_proposals set
    outcome = p_outcome,
    outcome_at = now(),
    outcome_actor_id = (p_actor ->> 'id')::uuid,
    outcome_actor_name = p_actor ->> 'name',
    outcome_actor_email = p_actor ->> 'email',
    outcome_note = p_note
  where id = (p_proposal).id
$$;

-- 4. Proposing ------------------------------------------------------------------------------

create or replace function public.assessment_propose_decline(
  p_application_id uuid,
  p_reasons text,
  p_declaration jsonb,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor);
  v_reasons text := app_private.require_reason(p_reasons, 'Declining an application');
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_open public.decline_proposals%rowtype;
  v_id uuid;
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);
  perform app_private.require_complete_application(v_application);

  -- A completed assessment is not turned into a declined application: it is
  -- reopened first, with a reason, which takes its Brief down.
  if v_application.decision is not null and v_application.evidence_reopened_at is null then
    raise exception using errcode = 'PT400',
      message = 'SAVE has already recorded its decision. To change it, reopen evidence collection first.';
  end if;

  select * into v_open
    from public.decline_proposals
   where application_id = p_application_id and outcome is null
     for update;
  if found then
    if app_private.decline_proposal_problem(v_open) is null then
      raise exception using errcode = 'PT409',
        message = 'A decline is already proposed for this application. Reload the page.';
    end if;
    perform app_private.close_decline(v_open, 'replaced', null, p_actor);
  end if;

  perform app_private.record_clear_declaration(
    v_application, 'assessment_lead', 'decline_proposal', null, p_declaration, p_actor
  );

  insert into public.decline_proposals
    (application_id, reasons, basis, proposed_actor_id, proposed_actor_name, proposed_actor_email)
  values
    (p_application_id, v_reasons, app_private.decline_basis(p_application_id),
     v_actor_id, p_actor ->> 'name', p_actor ->> 'email')
  returning id into v_id;

  perform app_private.record_staff_event(
    'decline_proposed', p_actor, p_application_id, v_reasons,
    jsonb_build_object('proposal_id', v_id, 'replaces', v_open.id)
  );

  return jsonb_build_object('proposal_id', v_id);
end;
$$;

-- 5. The second person -------------------------------------------------------------------------

-- Approving declines the application: nothing before it does.
create or replace function public.assessment_approve_decline(
  p_application_id uuid,
  p_proposal_id uuid,
  p_declaration jsonb,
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
  v_proposal public.decline_proposals%rowtype;
  v_problem text;
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);
  v_proposal := app_private.require_open_decline(p_application_id, p_proposal_id);

  if v_actor_id = v_proposal.proposed_actor_id then
    raise exception using errcode = 'PT403',
      message = 'You proposed this decline, so a different reviewer has to approve it.';
  end if;
  if not exists (
    select 1 from public.profiles p
     where p.id in (v_actor_id, v_proposal.proposed_actor_id)
       and p.role = 'admin'
       and p.deactivated_at is null
  ) then
    raise exception using errcode = 'PT403',
      message = 'A SAVE administrator has to be one of the two people who decline an application.';
  end if;

  v_problem := app_private.decline_proposal_problem(v_proposal);
  if v_problem is not null then
    raise exception using errcode = 'PT409', message = v_problem;
  end if;
  perform app_private.require_complete_application(v_application);

  perform app_private.record_clear_declaration(
    v_application, 'second_reviewer', 'decline_approval', null, p_declaration, p_actor
  );
  perform app_private.close_decline(v_proposal, 'approved', null, p_actor);

  update public.applications set
    decision = 'declined',
    decision_date = now(),
    decision_made_by = v_actor_id,
    decision_notes = v_proposal.reasons,
    decision_actor_id = v_actor_id,
    decision_actor_name = p_actor ->> 'name',
    decision_actor_email = p_actor ->> 'email',
    evidence_reopened_at = null,
    status = 'declined'
  where id = p_application_id;

  perform app_private.record_staff_event(
    'decision_recorded', p_actor, p_application_id, v_proposal.reasons,
    jsonb_build_object(
      'decision', 'declined',
      'proposal_id', v_proposal.id,
      'proposed_at', v_proposal.proposed_at,
      'proposed_by', jsonb_build_object(
        'id', v_proposal.proposed_actor_id,
        'name', v_proposal.proposed_actor_name,
        'email', v_proposal.proposed_actor_email
      ),
      'basis', v_proposal.basis,
      'previous', case when v_application.decision is not null then jsonb_build_object(
        'decision', v_application.decision,
        'date', v_application.decision_date,
        'notes', v_application.decision_notes,
        'by', v_application.decision_actor_name
      ) end
    )
  );

  return jsonb_build_object('decision', 'declined');
end;
$$;

-- The second person disagrees, or wants the reasons changed. The note is for
-- staff; the ministry never learns that a decline was proposed.
create or replace function public.assessment_send_back_decline(
  p_application_id uuid,
  p_proposal_id uuid,
  p_note text,
  p_declaration jsonb,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor);
  v_note text := app_private.require_reason(p_note, 'Sending a decline back');
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_proposal public.decline_proposals%rowtype;
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);
  v_proposal := app_private.require_open_decline(p_application_id, p_proposal_id);

  if v_actor_id = v_proposal.proposed_actor_id then
    raise exception using errcode = 'PT403',
      message = 'You proposed this decline. Withdraw it instead.';
  end if;

  perform app_private.record_clear_declaration(
    v_application, 'second_reviewer', 'decline_send_back', null, p_declaration, p_actor
  );
  perform app_private.close_decline(v_proposal, 'sent_back', v_note, p_actor);
  perform app_private.record_staff_event(
    'decline_sent_back', p_actor, p_application_id, v_note,
    jsonb_build_object('proposal_id', v_proposal.id)
  );

  return jsonb_build_object('outcome', 'sent_back');
end;
$$;

create or replace function public.assessment_withdraw_decline(
  p_application_id uuid,
  p_proposal_id uuid,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor);
  v_proposal public.decline_proposals%rowtype;
begin
  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);
  v_proposal := app_private.require_open_decline(p_application_id, p_proposal_id);

  if v_actor_id <> v_proposal.proposed_actor_id then
    raise exception using errcode = 'PT403',
      message = 'Only the person who proposed this decline can withdraw it. Send it back instead.';
  end if;

  perform app_private.close_decline(v_proposal, 'withdrawn', null, p_actor);
  perform app_private.record_staff_event(
    'decline_withdrawn', p_actor, p_application_id, null,
    jsonb_build_object('proposal_id', v_proposal.id)
  );

  return jsonb_build_object('outcome', 'withdrawn');
end;
$$;

-- 6. The formal decision completes an assessment -------------------------------------------------

-- As in 20261231180000_conflict_access_and_declined_briefs, for completed
-- assessments only: one person's word no longer declines an application.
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
  perform app_private.require_no_conflict(p_application_id, v_actor_id);
  if p_decision = 'declined' then
    raise exception using errcode = 'PT400',
      message = 'Declining an application takes two people: propose it, with reasons, and a different reviewer approves it.';
  end if;
  if p_decision is distinct from 'approved' then
    raise exception using errcode = 'PT400',
      message = 'This records a completed assessment, and nothing else.';
  end if;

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

  if exists (
    select 1 from public.decline_proposals d
     where d.application_id = p_application_id and d.outcome is null
  ) then
    raise exception using errcode = 'PT409',
      message = 'A decline is proposed for this application. Send it back, or have it withdrawn, before completing the assessment.';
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

-- 7. Grants ------------------------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname = 'public' and p.proname in (
             'decline_proposal_open', 'assessment_propose_decline',
             'assessment_approve_decline', 'assessment_send_back_decline',
             'assessment_withdraw_decline', 'assessment_decide'
           ))
        or (n.nspname = 'app_private' and p.proname in (
             'guard_decline_proposal', 'decline_basis', 'decline_proposal_problem',
             'require_open_decline', 'close_decline'
           ))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
