-- Every staff change to an assessment is one database transaction
-- (Linear USA-381; founder decisions F-7, M-2, M-11, B3, B4, P-2).
--
-- What: one function for each thing staff do to an assessment. Each one
--   1. checks that the person is active SAVE staff, and has not declared a
--      conflict of interest on this assessment (someone who has can still take a
--      Brief down, or hand the assessment to another reviewer);
--   2. locks the application, then its Brief;
--   3. makes the change;
--   4. records the Brief version the change produces, if donors would read
--      anything different;
--   5. withdraws the second reviewer's approval and unpublishes the Brief, if
--      the change is material or the approved version is no longer the latest;
--   6. writes one history event: who, when, what and why;
-- or, if any step fails, does nothing at all.
--
-- Why: these were separate calls. A failure between them, or a colleague
-- working at the same moment, could leave an approval standing on evidence that
-- had changed, or a change without its history.
--
-- An approval, a decision and a publication each also need (B3, M-2, M-11):
--   * the ministry's application to be in, with nothing left for it to change;
--   * a second reviewer who wrote none of the Brief and did not override the
--     score it rests on, and no conflict declared since by them or its author;
--   * every document added since the approval to have been reviewed.
--
-- How a stale write is refused: the server builds the Brief document from
-- brief_document_inputs, one snapshot of everything a Brief is made of, with
-- the planned change applied to it. The function makes the change, reads the
-- same inputs again, and compares. If they differ, someone else changed
-- something in between (or the plan was wrong), and everything rolls back. A
-- version is therefore only ever recorded from exactly what the database holds.
--
-- Errors carry the answer the server should give: PT400 (the request is
-- incomplete), PT403 (not allowed), PT404 (no such record), PT409 (it changed;
-- reload).
--
-- Access: service role only, after the server's own checks. Execute is revoked
-- from public, anon and authenticated.
--
-- Non-destructive: functions and grants only. Idempotent.
--
-- Deploy order: after 20261230120000_assessment_history_and_evidence_lock and
-- before the app code that calls these. The functions they replace
-- (brief_approve, brief_send_back, brief_save_edit,
-- voice_alignment_record_summary) stay for the code already deployed.

grant usage on schema app_private to service_role;

-- 1. Helpers -----------------------------------------------------------------

create or replace function app_private.iso_ms(p_at timestamptz)
returns text
language sql
stable
set search_path = ''
as $$
  -- The form JavaScript's toISOString() gives, so both sides compare equal.
  select to_char(p_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;

create or replace function app_private.require_reason(p_reason text, p_subject text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''), E' \t\r\n');
begin
  if length(v_reason) < 10 then
    raise exception using errcode = 'PT400',
      message = p_subject || ' needs a written reason of at least 10 characters.';
  end if;
  if length(v_reason) > 2000 then
    raise exception using errcode = 'PT400',
      message = 'Keep the reason under 2,000 characters.';
  end if;
  return v_reason;
end;
$$;

-- p_actor is {"id", "name", "email"}, from the server's own session check.
create or replace function app_private.require_staff(
  p_actor jsonb,
  p_admin_only boolean default false
)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  v_id uuid := nullif(p_actor ->> 'id', '')::uuid;
  v_role text;
begin
  select p.role into v_role
    from public.profiles p
   where p.id = v_id
     and p.deactivated_at is null;

  if v_role is null or v_role not in ('admin', 'reviewer') then
    raise exception using errcode = 'PT403',
      message = 'Only active SAVE staff can do this.';
  end if;
  if p_admin_only and v_role <> 'admin' then
    raise exception using errcode = 'PT403',
      message = 'Only a SAVE administrator can do this.';
  end if;

  return v_id;
end;
$$;

-- A conflict declared once stops that person for the whole assessment.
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
  if exists (
    select 1
      from public.assessment_declarations d
     where d.application_id = p_application_id
       and d.declarant_id = p_actor_id
       and d.has_disqualifying_conflict
  ) then
    raise exception using errcode = 'PT403',
      message = 'You declared a conflict of interest, so you cannot act on this assessment.';
  end if;
end;
$$;

-- The stages at which a Brief can stand approved: the ministry has submitted
-- everything, and can change none of it.
create or replace function app_private.is_assessed_stage(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    p_status in ('vetting_submitted', 'under_review', 'hard_stop', 'approved', 'declined'),
    false
  )
$$;

-- A status alone does not say that: staff can move an approved inquiry on.
create or replace function app_private.require_complete_application(
  p_application public.applications
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not app_private.is_assessed_stage((p_application).status)
     or not exists (
       select 1 from public.vetting_responses v
        where v.application_id = (p_application).id and v.submitted_at is not null
     ) then
    raise exception using errcode = 'PT400',
      message = 'The ministry''s Complete Application has to be in first.';
  end if;
end;
$$;

-- The application first, then its Brief: every function here takes them in
-- this order. The application lock covers the time before a Brief exists. It
-- does not conflict with the key-share locks that inserting child rows takes.
create or replace function app_private.lock_assessment(p_application_id uuid)
returns public.applications
language plpgsql
set search_path = ''
as $$
declare
  v_application public.applications%rowtype;
begin
  select * into v_application
    from public.applications
   where id = p_application_id
     for no key update;
  if not found then
    raise exception using errcode = 'PT404',
      message = 'This application could not be found.';
  end if;

  perform 1
     from public.donor_briefs
    where application_id = p_application_id
      for update;

  return v_application;
end;
$$;

create or replace function app_private.record_staff_event(
  p_action text,
  p_actor jsonb,
  p_application_id uuid default null,
  p_reason text default null,
  p_details jsonb default '{}'::jsonb,
  p_subject_id uuid default null,
  p_subject_label text default null,
  p_organization_id uuid default null
)
returns uuid
language sql
set search_path = ''
as $$
  insert into public.staff_audit_events
    (action, actor_id, actor_name, actor_email, application_id, organization_id,
     subject_id, subject_label, reason, details)
  values
    (p_action, nullif(p_actor ->> 'id', '')::uuid, p_actor ->> 'name', p_actor ->> 'email',
     p_application_id, p_organization_id, p_subject_id, p_subject_label,
     p_reason, coalesce(p_details, '{}'::jsonb))
  returning id
$$;

-- Records a declaration of NO conflict, in the same transaction as the act it
-- is for. A declared conflict never reaches this: the server records it by
-- itself and refuses the act.
create or replace function app_private.record_clear_declaration(
  p_application public.applications,
  p_role text,
  p_stage text,
  p_version_id uuid,
  p_declaration jsonb,
  p_actor jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_relationships text := btrim(coalesce(p_declaration ->> 'relationships', ''));
begin
  if length(v_relationships) = 0 or length(v_relationships) > 2000 then
    raise exception using errcode = 'PT400',
      message = 'Complete the conflict-of-interest declaration before you act on this assessment.';
  end if;

  insert into public.assessment_declarations
    (application_id, application_status, role, stage, declarant_id, declarant_name,
     declarant_email, relationships, has_disqualifying_conflict, brief_version_id)
  values
    ((p_application).id, (p_application).status, p_role, p_stage,
     (p_actor ->> 'id')::uuid, p_actor ->> 'name', p_actor ->> 'email',
     v_relationships, false, p_version_id);
end;
$$;

-- 2. What a Brief is made of --------------------------------------------------

create or replace function app_private.brief_wording(p_brief public.donor_briefs)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'cautions', to_jsonb((p_brief).cautions),
    'commendations', to_jsonb((p_brief).commendations),
    'headline', (p_brief).headline,
    'include_voice_alignment', (p_brief).include_voice_alignment,
    'ministry_description', (p_brief).ministry_description,
    'rationale', (p_brief).rationale,
    'recommendation_level', (p_brief).recommendation_level,
    'voice_alignment_statement', (p_brief).voice_alignment_statement
  )
$$;

-- Everything the Brief document is built from, in one snapshot. Null when the
-- application does not exist; "brief" is null when there is no Brief yet.
create or replace function public.brief_document_inputs(p_application_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'organization', jsonb_build_object(
      'name', o.legal_name,
      'focus', to_jsonb(o.primary_focus),
      'founded', o.year_founded,
      'countries', to_jsonb(o.countries),
      'state', o.state_of_incorporation
    ),
    -- Newest first.
    'checks', coalesce((
      select jsonb_agg(
               c.item
               order by (c.item ->> 'checked_at') collate "C" desc,
                        (c.item ->> 'id') collate "C"
             )
        from (
          select jsonb_build_object(
                   'id', e.id,
                   'source', e.source,
                   'status', e.status,
                   'checked_at', app_private.iso_ms(e.checked_at),
                   'recorded_by_reviewer',
                     coalesce(e.checked_by, e.checked_actor_id) is not null,
                   'raw_status', case
                     when jsonb_typeof(e.raw_result -> 'status') = 'string'
                     then e.raw_result ->> 'status'
                   end
                 ) as item
            from public.external_checks e
           where e.application_id = a.id
        ) c
    ), '[]'::jsonb),
    'record', jsonb_build_object(
      'application_status', a.status,
      'inquiry_approved', exists (
        select 1 from public.inquiry_events i
         where i.application_id = a.id and i.kind = 'approved'
      ),
      'complete_application_received', exists (
        select 1 from public.vetting_responses v
         where v.application_id = a.id and v.submitted_at is not null
      ),
      'scores', (select count(*) from public.scores s where s.application_id = a.id),
      'open_flags', (
        select count(*) from public.risk_flags r
         where r.application_id = a.id and not r.resolved
      ),
      'documents', (select count(*) from public.documents d where d.application_id = a.id),
      'unreviewed_documents', (
        select count(*) from public.documents d
         where d.application_id = a.id and not d.reviewed
      ),
      'notes', (select count(*) from public.reviewer_notes n where n.application_id = a.id)
    ),
    'brief', (
      select app_private.brief_wording(b)
             || jsonb_build_object('generated_at', app_private.iso_ms(b.generated_at))
        from public.donor_briefs b
       where b.application_id = a.id
    )
  )
  from public.applications a
  join public.organizations o on o.id = a.organization_id
  where a.id = p_application_id
$$;

-- The founder's thresholds (decision M-2), as in lib/recommendation-thresholds.ts:
-- a score is compared as stored, and a missing or impossible one indicates no
-- level. A unit test fails if the two ever differ.
create or replace function app_private.score_indicated_level(p_score integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_score is null or p_score < 0 or p_score > 100 then null
    when p_score >= 85 then 'Strongly Recommended'
    when p_score >= 70 then 'Recommended'
    when p_score >= 55 then 'Recommended with Conditions'
    else 'Not Recommended'
  end
$$;

-- What a recommendation rests on besides the Brief's own words. The second
-- reviewer sees it, it is compared again under the lock, and it is kept with
-- the approval.
create or replace function public.brief_approval_basis(p_application_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'score_id', s.id,
    'score', s.total_score,
    'hard_stop', coalesce(s.is_hard_stop, false),
    'indicated_level', app_private.score_indicated_level(s.total_score),
    'in_person_engagements', (
      select count(*) from public.diligence_engagements e
       where e.application_id = a.id
         and e.kind in ('onsite_visit', 'shared_meal')
         and e.status in ('completed', 'written_up')
    ),
    'in_person_exception', nullif(btrim(coalesce(a.relational_diligence_exception, '')), ''),
    'voice_alignment_status', v.confirmed_status,
    'voice_alignment_confirmed_at', app_private.iso_ms(v.confirmed_at),
    -- False once a newer synthesis stands in place of the one confirmed.
    'voice_alignment_current', coalesce(v.confirmed_generated_at = v.generated_at, false),
    -- The documents on file.
    'documents', coalesce((
      select jsonb_agg(d.id order by d.id)
        from public.documents d where d.application_id = a.id
    ), '[]'::jsonb)
  )
  from public.applications a
  left join lateral (
    select sc.id, sc.total_score, sc.is_hard_stop
      from public.scores sc
     where sc.application_id = a.id
     order by sc.calculated_at desc, sc.id desc
     limit 1
  ) s on true
  left join public.voice_alignment_summaries v on v.application_id = a.id
  where a.id = p_application_id
$$;

-- A level that departs from what the score indicates needs a written
-- justification. So does any level without a valid score, and any level but
-- "Not Recommended" while a hard stop stands.
create or replace function app_private.needs_justification(p_level text, p_basis jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select case
    when p_basis ->> 'indicated_level' is null then true
    when (p_basis ->> 'hard_stop')::boolean then p_level <> 'Not Recommended'
    else p_level is distinct from p_basis ->> 'indicated_level'
  end
$$;

create or replace function app_private.check_approval_rules(
  p_brief public.donor_briefs,
  p_basis jsonb
)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_level text := (p_brief).recommendation_level;
begin
  if v_level is null then
    raise exception using errcode = 'PT400',
      message = 'The Brief needs a recommendation level before it can be approved.';
  end if;

  if v_level = 'Strongly Recommended'
     and (p_basis ->> 'in_person_engagements')::integer = 0
     and p_basis ->> 'in_person_exception' is null then
    raise exception using errcode = 'PT400',
      message = 'Strongly Recommended needs completed time with leadership, or an administrator''s documented exception, before it can be approved.';
  end if;

  if app_private.needs_justification(v_level, p_basis)
     and length(btrim(coalesce((p_brief).rationale, ''))) < 20 then
    raise exception using errcode = 'PT400',
      message = 'This recommendation differs from the level the score indicates. The author must explain why in the Brief''s recommendation rationale (at least 20 characters) before it can be approved.';
  end if;

  if (p_brief).include_voice_alignment
     and not (p_basis ->> 'voice_alignment_current')::boolean then
    raise exception using errcode = 'PT400',
      message = 'The Brief includes Voice Alignment, but no reviewer has confirmed the status of the latest responses. Confirm it first.';
  end if;
end;
$$;

-- Everyone who has changed the Brief's wording is one of its authors, not only
-- the last to do so: each declared as its author first. A Brief whose author is
-- not on record has no second reviewer.
create or replace function app_private.require_not_author(
  p_brief public.donor_briefs,
  p_reviewer_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if coalesce((p_brief).generated_by, (p_brief).generated_actor_id) is null
     or p_reviewer_id in ((p_brief).generated_by, (p_brief).generated_actor_id)
     or exists (
       select 1 from public.assessment_declarations d
        where d.application_id = (p_brief).application_id
          and d.declarant_id = p_reviewer_id
          and d.role = 'brief_author'
          and not d.has_disqualifying_conflict
     ) then
    raise exception using errcode = 'PT403',
      message = 'The author of a Brief cannot be its second reviewer. Everyone who has changed its wording is one of its authors.';
  end if;
end;
$$;

-- Nothing reaches donors on one person's say-so (B3): the approver wrote none of
-- the Brief, and did not override the score it rests on, which would be
-- approving their own departure from it (M-2). A conflict declared since, by the
-- author or the approver, ends the Brief's independence too.
create or replace function app_private.check_independence(
  p_brief public.donor_briefs,
  p_approver_id uuid
)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  perform app_private.require_not_author(p_brief, p_approver_id);

  if exists (
    select 1
      from public.staff_audit_events e
     where e.application_id = (p_brief).application_id
       and e.action = 'score_overridden'
       and e.actor_id = p_approver_id
       and e.details ->> 'score_id' = (
         public.brief_approval_basis((p_brief).application_id) ->> 'score_id'
       )
  ) then
    raise exception using errcode = 'PT403',
      message = 'The reviewer who overrode this score cannot also approve the Brief that rests on it. Another reviewer must.';
  end if;

  if exists (
    select 1 from public.assessment_declarations d
     where d.application_id = (p_brief).application_id
       and d.declarant_id in (
         (p_brief).generated_by, (p_brief).generated_actor_id, p_approver_id
       )
       and d.has_disqualifying_conflict
  ) then
    raise exception using errcode = 'PT400',
      message = 'The author or the second reviewer of this Brief has declared a conflict of interest. Someone else must revise it, and a second reviewer must approve it again.';
  end if;
end;
$$;

-- 3. Versions and withdrawal --------------------------------------------------

-- The version holding exactly p_plan's document: the latest one if it already
-- matches, otherwise a new one. p_plan is {"inputs", "document", "hash"}, built
-- by the server. Refuses unless the inputs are what the database holds now.
create or replace function app_private.record_brief_version(
  p_brief public.donor_briefs,
  p_plan jsonb,
  p_author jsonb,
  p_reason text
)
returns public.brief_versions
language plpgsql
set search_path = ''
as $$
declare
  v_latest public.brief_versions%rowtype;
begin
  if p_plan is null
     or public.brief_document_inputs((p_brief).application_id)
        is distinct from p_plan -> 'inputs' then
    raise exception using errcode = 'PT409',
      message = 'The Brief changed while this was being saved. Nothing was saved.';
  end if;
  if jsonb_typeof(p_plan -> 'document') is distinct from 'object'
     or coalesce(p_plan ->> 'hash', '') !~ '^[0-9a-f]{64}$' then
    raise exception 'A Brief version needs its document and hash.';
  end if;

  select * into v_latest
    from public.brief_versions
   where brief_id = (p_brief).id
   order by version desc
   limit 1;

  if v_latest.id is null or v_latest.content_hash <> p_plan ->> 'hash' then
    insert into public.brief_versions
      (brief_id, application_id, version, content, content_hash,
       created_by, created_actor_name, created_actor_email, reason)
    values
      ((p_brief).id, (p_brief).application_id, coalesce(v_latest.version, 0) + 1,
       p_plan -> 'document', p_plan ->> 'hash',
       nullif(p_author ->> 'id', '')::uuid, p_author ->> 'name', p_author ->> 'email',
       p_reason)
    returning * into v_latest;
  end if;

  return v_latest;
end;
$$;

-- Withdraws a standing approval, takes the Brief down and records why. The
-- approved version stays in the history.
create or replace function app_private.withdraw_approval(
  p_brief public.donor_briefs,
  p_reason text,
  p_actor jsonb
)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.donor_briefs set
    approved_at = null,
    approved_by = null,
    approved_version_id = null,
    published = false,
    review_note = null,
    review_outcome = null
  where id = (p_brief).id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    ((p_brief).id, (p_brief).application_id, (p_brief).approved_version_id, 'withdrawn',
     nullif(p_actor ->> 'id', '')::uuid, p_actor ->> 'name', p_actor ->> 'email',
     p_reason);
end;
$$;

-- What every change ends with: the version it produces, and the withdrawal it
-- causes. p_material: the change alone is enough to withdraw. Returns
-- {"revoked", "was_published", "version_id", "version"}.
create or replace function app_private.settle_brief(
  p_application_id uuid,
  p_plan jsonb,
  p_material boolean,
  p_reason text,
  p_actor jsonb
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_brief public.donor_briefs%rowtype;
  v_version public.brief_versions%rowtype;
  v_revoked boolean := false;
begin
  select * into v_brief
    from public.donor_briefs
   where application_id = p_application_id;

  if not found then
    if p_plan is not null then
      raise exception using errcode = 'PT409',
        message = 'The Brief changed while this was being saved. Nothing was saved.';
    end if;
    return jsonb_build_object('revoked', false, 'was_published', false);
  end if;

  v_version := app_private.record_brief_version(v_brief, p_plan, p_actor, p_reason);

  if v_brief.approved_by is not null
     and (p_material or v_brief.approved_version_id is distinct from v_version.id) then
    perform app_private.withdraw_approval(v_brief, p_reason, p_actor);
    v_revoked := true;
  end if;

  return jsonb_build_object(
    'revoked', v_revoked,
    'was_published', v_revoked and coalesce(v_brief.published, false),
    'version_id', v_version.id,
    'version', v_version.version
  );
end;
$$;

-- What a formal decision and a publication both rest on: a second reviewer's
-- approval of the Brief exactly as the record stands now. p_approved_at is the
-- approval the person acting was shown. Returns the approved version.
create or replace function app_private.require_standing_approval(
  p_application public.applications,
  p_brief public.donor_briefs,
  p_approved_at timestamptz,
  p_plan jsonb
)
returns public.brief_versions
language plpgsql
set search_path = ''
as $$
declare
  v_version public.brief_versions%rowtype;
  v_approved_basis jsonb;
begin
  if (p_brief).approved_by is null
     or (p_brief).review_outcome is distinct from 'approved' then
    raise exception using errcode = 'PT400',
      message = 'A second reviewer must approve the Brief first.';
  end if;
  if (p_brief).approved_at is distinct from p_approved_at then
    raise exception using errcode = 'PT409',
      message = 'The Brief was approved again since you opened this page. Reload it, and read the Brief as it is now.';
  end if;
  perform app_private.require_complete_application(p_application);

  -- Uploads stay open until the decision (M-11), so the ministry may have added
  -- a document the approval never took into account. Said first: it also changes
  -- what the Brief says about documents, and approving again would not read it.
  select e.basis into v_approved_basis
    from public.brief_approval_events e
   where e.brief_id = (p_brief).id and e.event = 'approved'
   order by e.created_at desc, e.id desc
   limit 1;
  if exists (
    select 1 from public.documents d
     where d.application_id = (p_application).id
       and not d.reviewed
       and not coalesce(v_approved_basis -> 'documents' ? d.id::text, false)
  ) then
    raise exception using errcode = 'PT400',
      message = 'The ministry added a document after the Brief was approved, and nobody has reviewed it. Review it first: if it changes what SAVE found, the Brief has to be approved again.';
  end if;

  -- Donors read the approved version, so it must still be what the record says.
  select * into v_version
    from public.brief_versions
   where brief_id = (p_brief).id
   order by version desc
   limit 1;
  if v_version.id is distinct from (p_brief).approved_version_id
     or v_version.content_hash is distinct from p_plan ->> 'hash'
     or public.brief_document_inputs((p_application).id) is distinct from p_plan -> 'inputs' then
    raise exception using errcode = 'PT409',
      message = 'The record changed since the Brief was approved. A second reviewer must approve it again first.';
  end if;

  perform app_private.check_independence(p_brief, (p_brief).approved_by);
  perform app_private.check_approval_rules(
    p_brief, public.brief_approval_basis((p_application).id)
  );

  return v_version;
end;
$$;

-- 4. The Brief ----------------------------------------------------------------

-- Saves the author's wording: a first draft, or an edit. p_expected is the
-- wording the author started from (null for a first draft): if a colleague has
-- saved something else since, nothing is overwritten.
create or replace function public.brief_save(
  p_application_id uuid,
  p_expected jsonb,
  p_wording jsonb,
  p_slug text,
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
  v_application public.applications%rowtype;
  v_brief public.donor_briefs%rowtype;
  v_new public.donor_briefs%rowtype;
  v_changed boolean;
  v_fields constant text[] := array[
    'cautions', 'commendations', 'headline', 'include_voice_alignment',
    'ministry_description', 'rationale', 'recommendation_level',
    'voice_alignment_statement'
  ];
begin
  if (select array_agg(k order by k) from jsonb_object_keys(p_wording) k)
       is distinct from v_fields then
    raise exception 'A Brief is saved with exactly its wording fields.';
  end if;

  v_application := app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_brief
    from public.donor_briefs
   where application_id = p_application_id;

  if (v_brief.id is null) <> (p_expected is null)
     or (v_brief.id is not null
         and app_private.brief_wording(v_brief) is distinct from p_expected) then
    raise exception using errcode = 'PT409',
      message = 'The Brief changed while you were editing it. Nothing was saved.';
  end if;

  v_changed := v_brief.id is null or p_wording is distinct from p_expected;

  if v_changed then
    -- The author declares once for the application, before writing for it.
    if p_declaration is not null then
      perform app_private.record_clear_declaration(
        v_application, 'brief_author', 'brief_authoring',
        (select id from public.brief_versions
          where brief_id = v_brief.id order by version desc limit 1),
        p_declaration, p_actor
      );
    end if;
    if not exists (
      select 1 from public.assessment_declarations d
       where d.application_id = p_application_id
         and d.declarant_id = v_actor_id
         and d.role = 'brief_author'
         and not d.has_disqualifying_conflict
    ) then
      raise exception using errcode = 'PT400',
        message = 'Complete the conflict-of-interest declaration before you act on this assessment.';
    end if;

    v_new := jsonb_populate_record(v_brief, p_wording);

    -- Authorship follows the wording: whoever changes it is one of its authors,
    -- and so cannot be its second reviewer (check_independence).
    if v_brief.id is null then
      insert into public.donor_briefs
        (application_id, cautions, commendations, headline, include_voice_alignment,
         ministry_description, rationale, recommendation_level, voice_alignment_statement,
         slug, published, generated_at, generated_by,
         generated_actor_id, generated_actor_name, generated_actor_email)
      values
        (p_application_id, v_new.cautions, v_new.commendations, v_new.headline,
         v_new.include_voice_alignment, v_new.ministry_description, v_new.rationale,
         v_new.recommendation_level, v_new.voice_alignment_statement,
         p_slug, false,
         (p_plan #>> '{inputs,brief,generated_at}')::timestamptz, v_actor_id,
         v_actor_id, p_actor ->> 'name', p_actor ->> 'email');
    else
      update public.donor_briefs set
        cautions = v_new.cautions,
        commendations = v_new.commendations,
        headline = v_new.headline,
        include_voice_alignment = v_new.include_voice_alignment,
        ministry_description = v_new.ministry_description,
        rationale = v_new.rationale,
        recommendation_level = v_new.recommendation_level,
        voice_alignment_statement = v_new.voice_alignment_statement,
        slug = coalesce(slug, p_slug),
        pdf_path = null,
        generated_at = (p_plan #>> '{inputs,brief,generated_at}')::timestamptz,
        generated_by = v_actor_id,
        generated_actor_id = v_actor_id,
        generated_actor_name = p_actor ->> 'name',
        generated_actor_email = p_actor ->> 'email'
      where id = v_brief.id;
    end if;
  end if;

  return app_private.settle_brief(p_application_id, p_plan, v_changed, p_reason, p_actor)
    || jsonb_build_object('changed', v_changed);
end;
$$;

-- The second reviewer's approval. p_basis is what the reviewer was shown
-- (brief_approval_basis); if the score or the record behind the recommendation
-- has moved since, nothing is approved.
create or replace function public.brief_review_approve(
  p_application_id uuid,
  p_basis jsonb,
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
  v_basis jsonb;
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_brief from public.donor_briefs where application_id = p_application_id;
  if not found then
    raise exception using errcode = 'PT404',
      message = 'No donor brief exists for this application yet.';
  end if;
  perform app_private.check_independence(v_brief, v_actor_id);
  if v_brief.approved_by is not null then
    raise exception using errcode = 'PT409',
      message = 'This Brief is already approved.';
  end if;
  perform app_private.require_complete_application(v_application);

  -- The wording is the author's, whoever happens to record its version.
  v_version := app_private.record_brief_version(
    v_brief, p_plan,
    jsonb_build_object(
      'id', v_brief.generated_actor_id,
      'name', v_brief.generated_actor_name,
      'email', v_brief.generated_actor_email
    ),
    'Submitted for second-reviewer review'
  );

  v_basis := public.brief_approval_basis(p_application_id);
  if v_basis is distinct from p_basis then
    raise exception using errcode = 'PT409',
      message = 'The score or the record behind this Brief changed while you were reviewing it. Nothing was approved.';
  end if;
  perform app_private.check_approval_rules(v_brief, v_basis);
  -- F-5: a potential concern donors can see is explained to them.
  if v_version.content #> '{externalChecks,rows}' @> '[{"result": "Potential concern"}]'
     and not exists (
       select 1 from unnest(v_brief.cautions) c where btrim(c) <> ''
     ) then
    raise exception using errcode = 'PT400',
      message = 'The external checks show a potential concern, but Areas for donor awareness is empty. The author must address each potential concern there before the Brief can be approved.';
  end if;

  perform app_private.record_clear_declaration(
    v_application, 'second_reviewer', 'brief_approval', v_version.id, p_declaration, p_actor
  );

  update public.donor_briefs set
    approved_at = now(),
    approved_by = v_actor_id,
    approved_version_id = v_version.id,
    approved_actor_id = v_actor_id,
    approved_actor_name = p_actor ->> 'name',
    approved_actor_email = p_actor ->> 'email',
    review_note = null,
    review_outcome = 'approved',
    reviewed_at = now(),
    reviewed_by = v_actor_id,
    reviewed_actor_id = v_actor_id,
    reviewed_actor_name = p_actor ->> 'name',
    reviewed_actor_email = p_actor ->> 'email'
  where id = v_brief.id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, basis)
  values
    (v_brief.id, p_application_id, v_version.id, 'approved', v_actor_id,
     p_actor ->> 'name', p_actor ->> 'email',
     v_basis || jsonb_build_object(
       'level', v_brief.recommendation_level,
       'departs_from_score',
         app_private.needs_justification(v_brief.recommendation_level, v_basis)
     ));

  return jsonb_build_object('version_id', v_version.id, 'version', v_version.version);
end;
$$;

create or replace function public.brief_review_send_back(
  p_application_id uuid,
  p_note text,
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
  v_note text := btrim(coalesce(p_note, ''));
begin
  if length(v_note) = 0 then
    raise exception using errcode = 'PT400',
      message = 'Requesting changes needs a reason the author can act on.';
  end if;
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_brief from public.donor_briefs where application_id = p_application_id;
  if not found then
    raise exception using errcode = 'PT404',
      message = 'No donor brief exists for this application yet.';
  end if;
  perform app_private.require_not_author(v_brief, v_actor_id);

  v_version := app_private.record_brief_version(
    v_brief, p_plan,
    jsonb_build_object(
      'id', v_brief.generated_actor_id,
      'name', v_brief.generated_actor_name,
      'email', v_brief.generated_actor_email
    ),
    'Submitted for second-reviewer review'
  );

  perform app_private.record_clear_declaration(
    v_application, 'second_reviewer', 'brief_send_back', v_version.id, p_declaration, p_actor
  );

  update public.donor_briefs set
    approved_at = null,
    approved_by = null,
    approved_version_id = null,
    published = false,
    review_note = v_note,
    review_outcome = 'changes_requested',
    reviewed_at = now(),
    reviewed_by = v_actor_id,
    reviewed_actor_id = v_actor_id,
    reviewed_actor_name = p_actor ->> 'name',
    reviewed_actor_email = p_actor ->> 'email'
  where id = v_brief.id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    (v_brief.id, p_application_id, v_version.id, 'changes_requested', v_actor_id,
     p_actor ->> 'name', p_actor ->> 'email', v_note);

  return jsonb_build_object('version_id', v_version.id, 'version', v_version.version);
end;
$$;

-- Publishes the approved version, or takes it down. p_approved_at is the
-- approval the person publishing was shown. Taking it down needs no
-- declaration, no approval and no plan: removing something from donors is
-- always allowed.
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

-- Records a declared conflict of interest. It stands for the whole assessment,
-- whatever that person declares later. If they had already taken part in it, an
-- approval that rests on their work is no longer independent: it is withdrawn,
-- and a published Brief comes down, in the same transaction. Reading the evidence
-- or handing the assessment to a reviewer is not taking part.
create or replace function public.assessment_declare_conflict(
  p_application_id uuid,
  p_role text,
  p_stage text,
  p_relationships text,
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
  v_relationships text := btrim(coalesce(p_relationships, ''));
  v_took_part boolean;
begin
  if length(v_relationships) = 0 or length(v_relationships) > 2000 then
    raise exception using errcode = 'PT400',
      message = 'Describe the relationship in the conflict-of-interest declaration.';
  end if;

  select * into v_brief from public.donor_briefs where application_id = p_application_id;

  v_took_part := exists (
    select 1 from public.assessment_declarations d
     where d.application_id = p_application_id
       and d.declarant_id = v_actor_id
       and not d.has_disqualifying_conflict
  ) or exists (
    select 1 from public.staff_audit_events e
     where e.application_id = p_application_id
       and e.actor_id = v_actor_id
       and e.action not in (
         'document_opened', 'voice_alignment_responses_viewed', 'reviewer_assigned'
       )
  ) or exists (
    select 1 from public.reviewer_notes n
     where n.application_id = p_application_id and n.reviewer_actor_id = v_actor_id
  ) or exists (
    select 1 from public.inquiry_events i
     where i.application_id = p_application_id and i.actor_snapshot_id = v_actor_id
  ) or exists (
    select 1 from public.voice_alignment_requests q
     where q.application_id = p_application_id and q.invited_actor_id = v_actor_id
  ) or exists (
    select 1 from public.roadmap_items m
     where m.application_id = p_application_id and m.created_actor_id = v_actor_id
  );

  insert into public.assessment_declarations
    (application_id, application_status, role, stage, declarant_id, declarant_name,
     declarant_email, relationships, has_disqualifying_conflict, brief_version_id)
  values
    (p_application_id, v_application.status, p_role, p_stage, v_actor_id,
     p_actor ->> 'name', p_actor ->> 'email', v_relationships, true,
     (select v.id from public.brief_versions v
       where v.brief_id = v_brief.id order by v.version desc limit 1));

  if v_took_part and v_brief.approved_by is not null then
    perform app_private.withdraw_approval(
      v_brief,
      'someone who had worked on this assessment declared a conflict of interest',
      p_actor
    );
  end if;

  return jsonb_build_object(
    'revoked', v_took_part and v_brief.approved_by is not null,
    'was_published', v_took_part and v_brief.approved_by is not null
      and coalesce(v_brief.published, false)
  );
end;
$$;

-- 5. The formal decision, and evidence after it --------------------------------

-- p_approved_at is the approval of the Brief the administrator was shown.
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

-- Reopens uploads after a decision, or closes them again. Reopening withdraws
-- the approval and unpublishes: what SAVE stands behind is under review again.
-- The earlier decision, the approved version and every document stay as they are.
create or replace function public.evidence_collection_set(
  p_application_id uuid,
  p_open boolean,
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
  v_reason text := app_private.require_reason(
    p_reason,
    case when p_open then 'Reopening evidence collection' else 'Closing evidence collection' end
  );
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  if v_application.decision is null then
    raise exception using errcode = 'PT400',
      message = 'Evidence collection is open until SAVE records its decision.';
  end if;
  if (v_application.evidence_reopened_at is not null) = p_open then
    raise exception using errcode = 'PT409',
      message = case when p_open
        then 'Evidence collection is already open.'
        else 'Evidence collection is already closed.' end;
  end if;

  update public.applications set
    evidence_reopened_at = case when p_open then now() end
  where id = p_application_id;

  perform app_private.record_staff_event(
    case when p_open then 'evidence_reopened' else 'evidence_closed' end,
    p_actor, p_application_id, v_reason,
    jsonb_build_object(
      'decision', v_application.decision,
      'decision_date', v_application.decision_date,
      'reopened_at', v_application.evidence_reopened_at,
      'approved_version_id', (
        select b.approved_version_id from public.donor_briefs b
         where b.application_id = p_application_id
      )
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, p_open,
    case when p_open
      then 'evidence collection was reopened: ' || v_reason
      else 'evidence collection was closed: ' || v_reason end,
    p_actor
  );
end;
$$;

-- 6. Scores, checks and flags --------------------------------------------------

-- The maxima are the engine's own, as in lib/score-override.ts; a unit test
-- fails if the two ever differ.
create or replace function app_private.score_category_max(p_category text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_category
    when 'leadership' then 20
    when 'doctrine' then 15
    when 'governance' then 15
    when 'financial' then 20
    when 'fruit' then 20
    when 'external' then 10
  end
$$;

create or replace function public.assessment_override_score(
  p_application_id uuid,
  p_category text,
  p_score integer,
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
  v_reason text := app_private.require_reason(p_reason, 'A score override');
  v_max integer := app_private.score_category_max(p_category);
  v_old public.scores%rowtype;
  v_new public.scores%rowtype;
  v_from integer;
begin
  if v_max is null then
    raise exception using errcode = 'PT400', message = 'Choose a score category to override.';
  end if;
  if p_score is null or p_score < 0 or p_score > v_max then
    raise exception using errcode = 'PT400',
      message = format('The %s score must be a whole number from 0 to %s.', p_category, v_max);
  end if;

  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_old
    from public.scores
   where application_id = p_application_id
   order by calculated_at desc, id desc
   limit 1
     for update;
  if not found then
    raise exception using errcode = 'PT400', message = 'No score found for this application.';
  end if;

  v_from := coalesce(case p_category
    when 'leadership' then v_old.leadership_score
    when 'doctrine' then v_old.doctrine_score
    when 'governance' then v_old.governance_score
    when 'financial' then v_old.financial_score
    when 'fruit' then v_old.fruit_score
    when 'external' then v_old.external_trust_score
  end, 0);

  v_new := v_old;
  v_new.leadership_score := case p_category when 'leadership' then p_score else coalesce(v_old.leadership_score, 0) end;
  v_new.doctrine_score := case p_category when 'doctrine' then p_score else coalesce(v_old.doctrine_score, 0) end;
  v_new.governance_score := case p_category when 'governance' then p_score else coalesce(v_old.governance_score, 0) end;
  v_new.financial_score := case p_category when 'financial' then p_score else coalesce(v_old.financial_score, 0) end;
  v_new.fruit_score := case p_category when 'fruit' then p_score else coalesce(v_old.fruit_score, 0) end;
  v_new.external_trust_score := case p_category when 'external' then p_score else coalesce(v_old.external_trust_score, 0) end;
  v_new.total_score := v_new.leadership_score + v_new.doctrine_score + v_new.governance_score
    + v_new.financial_score + v_new.fruit_score + v_new.external_trust_score;

  update public.scores set
    leadership_score = v_new.leadership_score,
    doctrine_score = v_new.doctrine_score,
    governance_score = v_new.governance_score,
    financial_score = v_new.financial_score,
    fruit_score = v_new.fruit_score,
    external_trust_score = v_new.external_trust_score,
    total_score = v_new.total_score,
    override_by = v_actor_id,
    override_notes = '[' || p_category || '] ' || v_reason,
    override_actor_id = v_actor_id,
    override_actor_name = p_actor ->> 'name',
    override_actor_email = p_actor ->> 'email'
  where id = v_old.id;

  perform app_private.record_staff_event(
    'score_overridden', p_actor, p_application_id, v_reason,
    jsonb_build_object(
      'score_id', v_old.id,
      'category', p_category,
      'from', v_from,
      'to', p_score,
      'total_from', v_old.total_score,
      'total_to', v_new.total_score,
      'indicated_from', app_private.score_indicated_level(v_old.total_score),
      'indicated_to', app_private.score_indicated_level(v_new.total_score)
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true,
    format('the %s score was overridden from %s to %s', p_category, v_from, p_score),
    p_actor
  ) || jsonb_build_object('total', v_new.total_score);
end;
$$;

-- p_check: {"id", "source", "status", "summary", "score_impact", "checked_at",
-- "note"}. The row with that id is updated if it exists, otherwise added.
create or replace function public.assessment_save_check(
  p_application_id uuid,
  p_check jsonb,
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
  v_id uuid := (p_check ->> 'id')::uuid;
  v_checked_at timestamptz := (p_check ->> 'checked_at')::timestamptz;
  v_source text := btrim(coalesce(p_check ->> 'source', ''));
  v_status text := p_check ->> 'status';
  v_note text := nullif(btrim(coalesce(p_check ->> 'note', '')), '');
  v_old public.external_checks%rowtype;
  v_raw jsonb;
begin
  if v_source = '' or v_status is null
     or v_status not in ('pending', 'pass', 'flag', 'fail', 'not_applicable') then
    raise exception using errcode = 'PT400',
      message = 'A check needs its source and one of the listed results.';
  end if;

  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_old from public.external_checks where id = v_id for update;
  if v_old.id is not null
     and (v_old.application_id <> p_application_id or v_old.source <> v_source) then
    raise exception using errcode = 'PT404', message = 'That check could not be found.';
  end if;

  v_raw := case when jsonb_typeof(v_old.raw_result) = 'object' then v_old.raw_result else '{}'::jsonb end;
  if v_note is not null then
    v_raw := v_raw || jsonb_build_object('reviewer_override', jsonb_build_object(
      'note', v_note,
      'overridden_at', app_private.iso_ms(v_checked_at),
      'overridden_by', v_actor_id
    ));
  end if;

  if v_old.id is null then
    insert into public.external_checks
      (id, application_id, checked_at, checked_by, source, status, summary, raw_result,
       score_impact, checked_actor_id, checked_actor_name, checked_actor_email)
    values
      (v_id, p_application_id, v_checked_at, v_actor_id, v_source, v_status,
       p_check ->> 'summary', v_raw, (p_check ->> 'score_impact')::integer,
       v_actor_id, p_actor ->> 'name', p_actor ->> 'email');
  else
    update public.external_checks set
      checked_at = v_checked_at,
      checked_by = v_actor_id,
      status = v_status,
      summary = p_check ->> 'summary',
      raw_result = v_raw,
      score_impact = (p_check ->> 'score_impact')::integer,
      checked_actor_id = v_actor_id,
      checked_actor_name = p_actor ->> 'name',
      checked_actor_email = p_actor ->> 'email'
    where id = v_id;
  end if;

  perform app_private.record_staff_event(
    'external_check_saved', p_actor, p_application_id, v_note,
    jsonb_build_object(
      'check_id', v_id,
      'source', v_source,
      'from', v_old.status,
      'to', v_status
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true,
    format('the %s external check was changed', v_source),
    p_actor
  );
end;
$$;

create or replace function public.assessment_resolve_flag(
  p_application_id uuid,
  p_flag_id uuid,
  p_note text,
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
  v_note text := app_private.require_reason(p_note, 'Resolving a risk flag');
  v_flag public.risk_flags%rowtype;
begin
  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_flag
    from public.risk_flags
   where id = p_flag_id and application_id = p_application_id
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'That risk flag could not be found.';
  end if;
  if v_flag.resolved then
    raise exception using errcode = 'PT409', message = 'That risk flag is already resolved.';
  end if;

  update public.risk_flags set
    resolved = true,
    resolved_at = now(),
    resolved_by = v_actor_id,
    resolution_notes = v_note,
    resolved_actor_id = v_actor_id,
    resolved_actor_name = p_actor ->> 'name',
    resolved_actor_email = p_actor ->> 'email'
  where id = p_flag_id;

  perform app_private.record_staff_event(
    'risk_flag_resolved', p_actor, p_application_id, v_note,
    jsonb_build_object(
      'flag_id', v_flag.id,
      'flag_code', v_flag.flag_code,
      'severity', v_flag.severity
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true, 'a risk flag was resolved', p_actor
  );
end;
$$;

-- Records one evaluation run: the checks it completed, the score, its flags and
-- the stage the application reaches. p_results:
--   {"checks": [{"id", "source", "status", "summary", "raw_result",
--                "score_impact", "checked_at"}],
--    "replaces": [ids of the automated results these replace],
--    "score": {...}, "components": [...], "flags": [...],
--    "incomplete": [sources that did not finish and kept their earlier result]}
-- A result a reviewer recorded is never replaced: the new one is added beside
-- it. p_actor is null when the run started by itself.
create or replace function public.assessment_record_evaluation(
  p_application_id uuid,
  p_results jsonb,
  p_plan jsonb,
  p_actor jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_application public.applications%rowtype;
  v_replaces uuid[] := array(
    select value::uuid from jsonb_array_elements_text(coalesce(p_results -> 'replaces', '[]'::jsonb))
  );
  v_deleted integer;
  v_score public.scores%rowtype;
  v_previous_total integer;
  v_status text;
begin
  if p_actor is not null then
    perform app_private.require_staff(p_actor);
  end if;

  v_application := app_private.lock_assessment(p_application_id);
  if p_actor is not null then
    perform app_private.require_no_conflict(p_application_id, (p_actor ->> 'id')::uuid);
  end if;

  select total_score into v_previous_total
    from public.scores
   where application_id = p_application_id
   order by calculated_at desc, id desc
   limit 1;

  -- keep_previous_record keeps each replaced row.
  delete from public.external_checks e
   where e.id = any (v_replaces)
     and e.application_id = p_application_id
     and e.checked_by is null
     and e.checked_actor_id is null;
  get diagnostics v_deleted = row_count;
  if v_deleted <> cardinality(v_replaces) then
    raise exception using errcode = 'PT409',
      message = 'An external check changed while the evaluation was running.';
  end if;

  insert into public.external_checks
    (id, application_id, checked_at, source, status, summary, raw_result, score_impact)
  select c.id, p_application_id, c.checked_at, c.source, c.status, c.summary,
         coalesce(c.raw_result, '{}'::jsonb), c.score_impact
    from jsonb_to_recordset(coalesce(p_results -> 'checks', '[]'::jsonb)) as c(
      id uuid, checked_at timestamptz, source text, status text, summary text,
      raw_result jsonb, score_impact integer
    );

  v_score := jsonb_populate_record(null::public.scores, p_results -> 'score');
  if v_score.id is null then
    raise exception 'An evaluation needs its score.';
  end if;
  insert into public.scores
    (id, application_id, calculated_at, calculated_by, total_score, leadership_score,
     doctrine_score, governance_score, financial_score, fruit_score,
     external_trust_score, is_hard_stop, hard_stop_reason)
  values
    (v_score.id, p_application_id, v_score.calculated_at, coalesce(v_score.calculated_by, 'engine'),
     v_score.total_score, v_score.leadership_score, v_score.doctrine_score,
     v_score.governance_score, v_score.financial_score, v_score.fruit_score,
     v_score.external_trust_score, coalesce(v_score.is_hard_stop, false), v_score.hard_stop_reason);

  insert into public.score_components
    (score_id, category, criterion, max_points, awarded_points, rationale)
  select v_score.id, c.category, c.criterion, c.max_points, c.awarded_points, c.rationale
    from jsonb_to_recordset(coalesce(p_results -> 'components', '[]'::jsonb)) as c(
      category text, criterion text, max_points integer, awarded_points integer, rationale text
    );

  -- A flag already on record, resolved or not, is never filed twice.
  insert into public.risk_flags
    (application_id, severity, category, flag_code, description, flagged_by)
  select distinct on (f.flag_code)
         p_application_id, f.severity, f.category, f.flag_code, f.description,
         coalesce(f.flagged_by, 'engine')
    from jsonb_to_recordset(coalesce(p_results -> 'flags', '[]'::jsonb)) as f(
      severity text, category text, flag_code text, description text, flagged_by text
    )
   where not exists (
     select 1 from public.risk_flags r
      where r.application_id = p_application_id and r.flag_code = f.flag_code
   );

  -- Only an application still in evaluation is moved. A run after SAVE has
  -- decided never quietly reopens the decision.
  v_status := v_application.status;
  if v_status in ('vetting_submitted', 'under_review', 'hard_stop') then
    v_status := case
      when coalesce(v_score.is_hard_stop, false) or exists (
        select 1 from public.risk_flags r
         where r.application_id = p_application_id and r.severity = 'hard_stop'
      ) then 'hard_stop'
      else 'under_review'
    end;
    if v_status <> v_application.status then
      update public.applications set status = v_status where id = p_application_id;
    end if;
  end if;

  perform app_private.record_staff_event(
    'evaluation_recorded', p_actor, p_application_id, null,
    jsonb_build_object(
      'score_id', v_score.id,
      'total_from', v_previous_total,
      'total_to', v_score.total_score,
      'hard_stop', coalesce(v_score.is_hard_stop, false),
      'checks', (
        select coalesce(jsonb_object_agg(c.source, c.status), '{}'::jsonb)
          from jsonb_to_recordset(coalesce(p_results -> 'checks', '[]'::jsonb))
            as c(source text, status text)
      ),
      'incomplete', coalesce(p_results -> 'incomplete', '[]'::jsonb),
      'status_from', v_application.status,
      'status_to', v_status
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true,
    'the external checks and score were run again',
    p_actor
  ) || jsonb_build_object('status', v_status, 'total', v_score.total_score);
end;
$$;

-- 7. Documents, notes, time with leadership, Voice Alignment --------------------

create or replace function public.assessment_review_document(
  p_application_id uuid,
  p_document_id uuid,
  p_reviewed boolean,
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
  v_document public.documents%rowtype;
begin
  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_document
    from public.documents
   where id = p_document_id and application_id = p_application_id
     for update;
  if not found then
    raise exception using errcode = 'PT404', message = 'That document could not be found.';
  end if;

  if v_document.reviewed is distinct from p_reviewed then
    -- Un-reviewing clears who reviewed it: after this, nobody has. The history
    -- keeps who had.
    update public.documents set
      reviewed = p_reviewed,
      reviewer_id = case when p_reviewed then v_actor_id end,
      reviewer_actor_id = case when p_reviewed then v_actor_id end,
      reviewer_actor_name = case when p_reviewed then p_actor ->> 'name' end,
      reviewer_actor_email = case when p_reviewed then p_actor ->> 'email' end
    where id = p_document_id;

    perform app_private.record_staff_event(
      case when p_reviewed then 'document_reviewed' else 'document_review_cleared' end,
      p_actor, p_application_id, null,
      jsonb_build_object(
        'document_id', v_document.id,
        'document_type', v_document.document_type,
        'file_name', v_document.file_name
      )
    );
  end if;

  return app_private.settle_brief(
    p_application_id, p_plan, false, 'the documents reviewed changed', p_actor
  );
end;
$$;

create or replace function public.assessment_add_note(
  p_application_id uuid,
  p_section text,
  p_note text,
  p_ministry_facing boolean,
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
begin
  if length(btrim(coalesce(p_note, ''))) = 0 then
    raise exception using errcode = 'PT400', message = 'Write the note first.';
  end if;

  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  -- The note is its own record: who wrote it and when is on the row.
  insert into public.reviewer_notes
    (application_id, reviewer_id, section, note, is_internal,
     reviewer_actor_id, reviewer_actor_name, reviewer_actor_email)
  values
    (p_application_id, v_actor_id, p_section, p_note, p_ministry_facing is not true,
     v_actor_id, p_actor ->> 'name', p_actor ->> 'email');

  return app_private.settle_brief(
    p_application_id, p_plan, false, 'the first reviewer note was recorded', p_actor
  );
end;
$$;

-- p_fields holds the columns lib/diligence-shared.ts builds. A null
-- p_engagement_id adds one. The change is material when the engagement has
-- taken place (before or after the change) and any of what SAVE found or shares
-- differs: v_findings, everything but the date, place, people, follow-ups,
-- private notes and links.
create or replace function public.assessment_save_engagement(
  p_application_id uuid,
  p_engagement_id uuid,
  p_fields jsonb,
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
  v_application public.applications%rowtype;
  v_old public.diligence_engagements%rowtype;
  v_new public.diligence_engagements%rowtype;
  v_happened constant text[] := array['completed', 'written_up'];
  v_findings constant text[] := array[
    'kind', 'status', 'visibility', 'donor_excerpt', 'narrative', 'strengths', 'concerns',
    'leadership_character_observations', 'culture_observations', 'org_health_observations',
    'character_confidence', 'culture_confidence', 'org_health_confidence'
  ];
  v_changed text[];
  v_material boolean;
begin
  v_application := app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  if p_engagement_id is not null then
    select * into v_old
      from public.diligence_engagements
     where id = p_engagement_id and application_id = p_application_id
       for update;
    if not found then
      raise exception using errcode = 'PT404', message = 'That engagement could not be found.';
    end if;
  end if;

  -- The record's own identity is never taken from the request.
  v_new := jsonb_populate_record(
    v_old,
    p_fields - array[
      'id', 'application_id', 'organization_id', 'created_at', 'created_by',
      'created_actor_id', 'created_actor_name', 'created_actor_email', 'updated_at'
    ]
  );

  if p_engagement_id is null then
    v_new.id := gen_random_uuid();
    v_new.application_id := p_application_id;
    v_new.organization_id := v_application.organization_id;
    v_new.created_at := now();
    v_new.updated_at := now();
    v_new.created_by := v_actor_id;
    v_new.created_actor_id := v_actor_id;
    v_new.created_actor_name := p_actor ->> 'name';
    v_new.created_actor_email := p_actor ->> 'email';
    insert into public.diligence_engagements select v_new.*;
  else
    update public.diligence_engagements set
      kind = v_new.kind,
      occurred_on = v_new.occurred_on,
      location = v_new.location,
      save_participants = v_new.save_participants,
      ministry_participants = v_new.ministry_participants,
      narrative = v_new.narrative,
      leadership_character_observations = v_new.leadership_character_observations,
      culture_observations = v_new.culture_observations,
      org_health_observations = v_new.org_health_observations,
      character_confidence = v_new.character_confidence,
      culture_confidence = v_new.culture_confidence,
      org_health_confidence = v_new.org_health_confidence,
      strengths = v_new.strengths,
      concerns = v_new.concerns,
      follow_ups = v_new.follow_ups,
      status = v_new.status,
      visibility = v_new.visibility,
      donor_excerpt = v_new.donor_excerpt,
      private_notes = v_new.private_notes,
      linked_voice_alignment_request_id = v_new.linked_voice_alignment_request_id
    where id = p_engagement_id;
  end if;

  v_changed := array(
    select f from unnest(v_findings) f
     where to_jsonb(v_new) -> f is distinct from to_jsonb(v_old) -> f
     order by f
  );
  v_material := cardinality(v_changed) > 0
    and (v_new.status = any (v_happened) or coalesce(v_old.status = any (v_happened), false));

  perform app_private.record_staff_event(
    case when p_engagement_id is null then 'engagement_added' else 'engagement_updated' end,
    p_actor, p_application_id, null,
    jsonb_build_object(
      'engagement_id', v_new.id,
      'kind', v_new.kind,
      'status_from', v_old.status,
      'status_to', v_new.status,
      'changed', to_jsonb(v_changed)
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan, v_material,
    'the record of time with leadership changed', p_actor
  );
end;
$$;

-- An administrator's documented exception to in-person time (B4). p_exception
-- null clears it. Both need a reason, and both stay in the history. p_expected is
-- the exception the administrator was shown, null for none.
create or replace function public.assessment_set_relational_exception(
  p_application_id uuid,
  p_expected text,
  p_exception text,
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
  v_actor_id uuid := app_private.require_staff(p_actor, true);
  v_exception text := nullif(btrim(coalesce(p_exception, '')), '');
  v_reason text := app_private.require_reason(
    coalesce(v_exception, p_reason),
    case when v_exception is null then 'Clearing the exception' else 'An exception' end
  );
  v_application public.applications%rowtype := app_private.lock_assessment(p_application_id);
  v_current text := nullif(btrim(coalesce(v_application.relational_diligence_exception, '')), '');
begin
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  if v_current is distinct from nullif(btrim(coalesce(p_expected, '')), '') then
    raise exception using errcode = 'PT409',
      message = 'The exception changed since you opened this page. Read it as it is now first.';
  end if;
  if v_current is not distinct from v_exception then
    raise exception using errcode = 'PT409',
      message = case when v_exception is null
        then 'There is no exception to clear.'
        else 'That exception is already recorded.' end;
  end if;

  update public.applications set
    relational_diligence_exception = v_exception
  where id = p_application_id;

  perform app_private.record_staff_event(
    case when v_exception is null then 'relational_exception_cleared' else 'relational_exception_set' end,
    p_actor, p_application_id, v_reason,
    jsonb_build_object('previous', v_application.relational_diligence_exception)
  );

  return app_private.settle_brief(
    p_application_id, p_plan, true,
    'the exception to in-person time with leadership changed', p_actor
  );
end;
$$;

-- P-2: the AI suggests a Voice Alignment status; a reviewer decides it.
-- p_generated_at is the synthesis the reviewer read. A status that differs from
-- the suggestion needs a reason.
create or replace function public.voice_alignment_confirm_status(
  p_application_id uuid,
  p_status text,
  p_generated_at text,
  p_note text,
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
  v_summary public.voice_alignment_summaries%rowtype;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_status is null
     or p_status not in ('aligned', 'partially_aligned', 'misaligned', 'insufficient_data') then
    raise exception using errcode = 'PT400', message = 'Choose a Voice Alignment status.';
  end if;

  perform app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  select * into v_summary
    from public.voice_alignment_summaries
   where application_id = p_application_id
     for update;
  if not found then
    raise exception using errcode = 'PT400',
      message = 'There is no Voice Alignment synthesis to confirm yet.';
  end if;
  if app_private.iso_ms(v_summary.generated_at) is distinct from p_generated_at then
    raise exception using errcode = 'PT409',
      message = 'The Voice Alignment synthesis changed since you read it. Read the new one, then confirm.';
  end if;
  if p_status <> v_summary.status then
    v_note := app_private.require_reason(v_note, 'A status that differs from the AI suggestion');
  end if;

  update public.voice_alignment_summaries set
    confirmed_status = p_status,
    confirmed_generated_at = v_summary.generated_at,
    confirmed_at = now(),
    confirmed_by = v_actor_id,
    confirmed_actor_id = v_actor_id,
    confirmed_actor_name = p_actor ->> 'name',
    confirmed_actor_email = p_actor ->> 'email',
    confirmed_note = v_note
  where id = v_summary.id;

  perform app_private.record_staff_event(
    'voice_alignment_status_confirmed', p_actor, p_application_id, v_note,
    jsonb_build_object(
      'suggested', v_summary.status,
      'from', v_summary.confirmed_status,
      'to', p_status
    )
  );

  return app_private.settle_brief(
    p_application_id, p_plan,
    v_summary.confirmed_status is distinct from p_status,
    'the confirmed Voice Alignment status changed', p_actor
  );
end;
$$;

-- 8. The inquiry, the stage and the reviewer --------------------------------------

create or replace function public.inquiry_decide(
  p_application_id uuid,
  p_action text,
  p_staff_note text,
  p_ministry_message text,
  p_cycle_year integer,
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
  v_status text := case p_action
    when 'approve' then 'inquiry_approved'
    when 'request_more_info' then 'more_info_requested'
    when 'decline' then 'inquiry_rejected'
  end;
  v_note text := nullif(btrim(coalesce(p_staff_note, '')), '');
begin
  if v_status is null then
    raise exception using errcode = 'PT400', message = 'Choose what to do with this inquiry.';
  end if;
  if v_application.status not in ('inquiry_submitted', 'more_info_requested') then
    raise exception using errcode = 'PT409',
      message = 'This application is no longer at the inquiry stage, so inquiry actions do not apply.';
  end if;
  if not exists (
    select 1 from public.inquiry_responses r
     where r.application_id = p_application_id and r.submitted_at is not null
  ) then
    raise exception using errcode = 'PT400',
      message = 'The ministry has not submitted its inquiry yet.';
  end if;
  if p_action <> 'approve' and v_note is null then
    raise exception using errcode = 'PT400', message = 'Record the reason first.';
  end if;
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  if p_action = 'approve' then
    perform app_private.record_clear_declaration(
      v_application, 'assessment_lead', 'inquiry_approval', null, p_declaration, p_actor
    );
  end if;

  update public.applications set
    status = v_status,
    -- The cycle year is set once, when SAVE takes the ministry into assessment.
    cycle_year = case when p_action = 'approve' then coalesce(cycle_year, p_cycle_year) else cycle_year end
  where id = p_application_id;

  insert into public.inquiry_events
    (application_id, kind, actor_id, staff_note, ministry_message,
     actor_snapshot_id, actor_snapshot_name, actor_snapshot_email)
  values
    (p_application_id,
     case p_action when 'approve' then 'approved' when 'decline' then 'rejected' else 'more_info_requested' end,
     v_actor_id, v_note, nullif(btrim(coalesce(p_ministry_message, '')), ''),
     v_actor_id, p_actor ->> 'name', p_actor ->> 'email');

  return app_private.settle_brief(
    p_application_id, p_plan, not app_private.is_assessed_stage(v_status),
    'the inquiry decision was recorded', p_actor
  ) || jsonb_build_object('status', v_status);
end;
$$;

-- Moves an application between stages by hand. The inquiry stage is left only
-- through inquiry_decide, and a decision is recorded only by assessment_decide:
-- each carries its own checks, declaration and history. Going back to a stage
-- where the ministry can change its answers withdraws an approval: it was given
-- on the answers as they were.
create or replace function public.application_set_status(
  p_application_id uuid,
  p_expected_status text,
  p_status text,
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
  v_application public.applications%rowtype;
  v_inquiry_outcome text;
  v_reopens boolean;
begin
  v_application := app_private.lock_assessment(p_application_id);
  perform app_private.require_no_conflict(p_application_id, v_actor_id);

  if v_application.status is distinct from p_expected_status then
    raise exception using errcode = 'PT409',
      message = 'The status changed since you opened this page. Reload it first.';
  end if;
  if p_status in ('approved', 'declined') then
    raise exception using errcode = 'PT400',
      message = 'Approving or declining an assessment is a formal SAVE decision, not a status change. Record it in the decision section, which requires an approved donor brief.';
  end if;
  if p_status is null or p_status not in (
    'inquiry_submitted', 'more_info_requested', 'inquiry_approved', 'vetting_submitted', 'under_review'
  ) then
    raise exception using errcode = 'PT400', message = 'Choose one of the listed stages.';
  end if;

  if p_status <> v_application.status then
    if v_application.status in ('inquiry_submitted', 'more_info_requested') then
      raise exception using errcode = 'PT400',
        message = 'An inquiry leaves its stage through the inquiry actions: approve, request more information, or decline.';
    end if;
    select i.kind into v_inquiry_outcome
      from public.inquiry_events i
     where i.application_id = p_application_id and i.kind in ('approved', 'rejected')
     order by i.occurred_at desc, i.created_at desc
     limit 1;
    -- An application approved before inquiry events were kept is past that
    -- stage without one.
    if p_status in ('inquiry_approved', 'vetting_submitted', 'under_review')
       and v_inquiry_outcome is distinct from 'approved'
       and (
         v_inquiry_outcome is not null
         or not (v_application.status = 'inquiry_approved'
                 or app_private.is_assessed_stage(v_application.status))
       ) then
      raise exception using errcode = 'PT400',
        message = 'An inquiry must be approved before it can move into assessment. Return it to the inquiry stage and use the inquiry actions.';
    end if;

    update public.applications set status = p_status where id = p_application_id;

    perform app_private.record_staff_event(
      'status_changed', p_actor, p_application_id, null,
      jsonb_build_object('from', v_application.status, 'to', p_status)
    );
  end if;

  v_reopens := p_status <> v_application.status
    and not app_private.is_assessed_stage(p_status);

  return app_private.settle_brief(
    p_application_id, p_plan, v_reopens,
    case when v_reopens
      then 'the application went back to a stage where the ministry can change its answers'
      else 'the application status changed' end,
    p_actor
  );
end;
$$;

-- Hands an assessment to a reviewer. Open to someone who declared a conflict:
-- it is how they hand it on.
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
  if exists (
    select 1 from public.assessment_declarations d
     where d.application_id = p_application_id
       and d.declarant_id = p_reviewer_id
       and d.has_disqualifying_conflict
  ) then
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

-- 9. What staff opened, and preview links ------------------------------------------

-- Records that confidential material was opened. Only these actions: nothing
-- else can be written to the history without the change it describes.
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
  perform app_private.record_staff_event(p_action, p_actor, p_application_id, null, p_details);
end;
$$;

create or replace function public.preview_link_create(
  p_link jsonb,
  p_actor jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor, true);
  v_link public.preview_links%rowtype;
begin
  insert into public.preview_links
    (token_hash, scope, organization_id, label, expires_at, created_by, created_by_name)
  values
    (p_link ->> 'token_hash', p_link ->> 'scope', (p_link ->> 'organization_id')::uuid,
     p_link ->> 'label', (p_link ->> 'expires_at')::timestamptz, v_actor_id,
     coalesce(p_actor ->> 'name', p_actor ->> 'email'))
  returning * into v_link;

  perform app_private.record_staff_event(
    'preview_link_created', p_actor, null, null,
    jsonb_build_object('link_id', v_link.id, 'scope', v_link.scope, 'expires_at', v_link.expires_at),
    null, v_link.label, v_link.organization_id
  );

  return v_link.id;
end;
$$;

create or replace function public.preview_link_revoke(
  p_link_id uuid,
  p_actor jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor, true);
  v_link public.preview_links%rowtype;
begin
  update public.preview_links set
    revoked_at = now(),
    revoked_by = v_actor_id
  where id = p_link_id and revoked_at is null
  returning * into v_link;

  if v_link.id is not null then
    perform app_private.record_staff_event(
      'preview_link_revoked', p_actor, null, null,
      jsonb_build_object('link_id', v_link.id, 'scope', v_link.scope),
      null, v_link.label, v_link.organization_id
    );
  end if;
end;
$$;

-- 10. Grants ---------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname = 'public' and p.proname in (
             'brief_document_inputs', 'brief_approval_basis', 'brief_save',
             'brief_review_approve', 'brief_review_send_back', 'brief_set_published',
             'assessment_declare_conflict', 'assessment_decide',
             'evidence_collection_set', 'assessment_override_score',
             'assessment_save_check', 'assessment_resolve_flag', 'assessment_record_evaluation',
             'assessment_review_document', 'assessment_add_note', 'assessment_save_engagement',
             'assessment_set_relational_exception', 'voice_alignment_confirm_status',
             'inquiry_decide', 'application_set_status', 'application_assign_reviewer',
             'staff_record_access', 'preview_link_create', 'preview_link_revoke'
           ))
        or (n.nspname = 'app_private' and p.proname in (
             'iso_ms', 'require_reason', 'require_staff', 'require_no_conflict',
             'is_assessed_stage', 'require_complete_application', 'lock_assessment',
             'record_staff_event',
             'record_clear_declaration', 'brief_wording', 'score_indicated_level',
             'needs_justification', 'check_approval_rules', 'require_not_author',
             'check_independence', 'record_brief_version', 'withdraw_approval',
             'settle_brief', 'require_standing_approval', 'score_category_max'
           ))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
