-- Permanent assessment history, and uploads that close at the decision
-- (Linear USA-381; founder decisions M-2, M-11, B4, P-2).
--
-- What:
--   * staff_audit_events (new): who did what to an assessment or a staff
--     account, when and why. Append-only.
--   * assessment_record_history (new): the row as it was, each time a check,
--     flag, score, engagement, document, note or Voice Alignment synthesis is
--     changed or removed, whatever changed it, and the answers a ministry had
--     submitted when it changes them (the identity details its inquiry asks for
--     are kept on the organization, so that row too). Append-only.
--   * inquiry_events becomes append-only, like the other history tables.
--   * brief_approval_events also records publication and unpublication, and the
--     basis (score, indicated level) an approval was given on.
--   * voice_alignment_summaries gains the status a reviewer confirmed, kept
--     apart from the status the AI suggested.
--   * One Brief per application, and only the four official recommendation
--     levels.
--   * A score override cannot be stored without a written reason.
--   * Document uploads close once an assessment decision is recorded, in the
--     documents table and in file storage, and reopen only through
--     applications.evidence_reopened_at (set by the next migration's function,
--     with a reason). A document that has been submitted can be reviewed, but
--     never changed or deleted.
--
-- Why: an assessment has to stay explainable after the people and the facts
-- have moved on, and evidence behind a decision must not be replaced.
--
-- Access: both new tables are read by staff only and written only by server
-- code (service role) or, for assessment_record_history, by its trigger.
--
-- Non-destructive: adds tables, columns, constraints, triggers and policies.
-- No existing row is changed. Idempotent: safe to run twice.
--
-- Deploy order: before 20261230130000_atomic_assessment_changes, and before
-- the app code that uses either. The app code already deployed keeps working.

-- 1. Staff history ----------------------------------------------------------

create table if not exists public.staff_audit_events (
  id uuid primary key default gen_random_uuid(),
  occurred_at timestamptz not null default now(),
  -- Null only when the system acted by itself (an automatic evaluation run).
  actor_id uuid,
  actor_name text,
  actor_email text,
  action text not null,
  application_id uuid references public.applications (id) on delete restrict,
  organization_id uuid references public.organizations (id) on delete restrict,
  -- The staff account the action was about, when it was about one.
  subject_id uuid,
  subject_label text,
  reason text,
  -- What changed: before and after values, never a document's contents.
  details jsonb not null default '{}'::jsonb
);

alter table public.staff_audit_events
  drop constraint if exists staff_audit_events_action_check;
alter table public.staff_audit_events
  add constraint staff_audit_events_action_check check (action in (
    'status_changed',
    'reviewer_assigned',
    'decision_recorded',
    'evidence_reopened',
    'evidence_closed',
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

-- These are never recorded without the reason, whatever code records them.
alter table public.staff_audit_events
  drop constraint if exists staff_audit_events_reason_check;
alter table public.staff_audit_events
  add constraint staff_audit_events_reason_check check (
    action not in (
      'decision_recorded',
      'evidence_reopened',
      'evidence_closed',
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

create index if not exists staff_audit_events_application_idx
  on public.staff_audit_events (application_id, occurred_at desc);
create index if not exists staff_audit_events_subject_idx
  on public.staff_audit_events (subject_id, occurred_at desc);
create index if not exists staff_audit_events_organization_idx
  on public.staff_audit_events (organization_id);

-- 2. Records as they were ----------------------------------------------------

create table if not exists public.assessment_record_history (
  id uuid primary key default gen_random_uuid(),
  -- The same moment as the staff_audit_events row of the action that did it:
  -- both are the transaction's own time.
  replaced_at timestamptz not null default now(),
  table_name text not null,
  record_id uuid not null,
  -- No foreign key: the history outlives the record it describes.
  application_id uuid,
  operation text not null
    constraint assessment_record_history_operation_check
    check (operation in ('changed', 'removed')),
  previous jsonb not null
);

create index if not exists assessment_record_history_application_idx
  on public.assessment_record_history (application_id, replaced_at desc);
create index if not exists assessment_record_history_record_idx
  on public.assessment_record_history (record_id);

-- Security definer so that the previous row is kept whoever makes the change.
create or replace function app_private.keep_previous_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous jsonb := to_jsonb(old);
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'updated_at') = (v_previous - 'updated_at') then
    return null;
  end if;

  insert into public.assessment_record_history
    (table_name, record_id, application_id, operation, previous)
  values (
    tg_table_name,
    (v_previous ->> 'id')::uuid,
    coalesce(
      (v_previous ->> 'application_id')::uuid,
      (select s.application_id
         from public.scores s
        where s.id = (v_previous ->> 'score_id')::uuid)
    ),
    case tg_op when 'UPDATE' then 'changed' else 'removed' end,
    v_previous
  );

  return null;
end;
$$;

revoke all on function app_private.keep_previous_record() from public;

do $$
declare
  t text;
begin
  foreach t in array array[
    'diligence_engagements',
    'documents',
    'external_checks',
    'reviewer_notes',
    'risk_flags',
    'score_components',
    'scores',
    'voice_alignment_summaries'
  ] loop
    execute format('drop trigger if exists %I on public.%I', t || '_keep_previous', t);
    execute format(
      'create trigger %I after update or delete on public.%I '
      'for each row execute function app_private.keep_previous_record()',
      t || '_keep_previous', t
    );
  end loop;

  -- What a ministry submitted. A draft is the ministry's own to change; an
  -- inquiry SAVE reopened for more information keeps the answers it was
  -- submitted with.
  foreach t in array array['inquiry_responses', 'vetting_responses'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_keep_submitted', t);
    execute format(
      'create trigger %I after update or delete on public.%I '
      'for each row when (old.submitted_at is not null) '
      'execute function app_private.keep_previous_record()',
      t || '_keep_submitted', t
    );
  end loop;
end $$;

-- The inquiry's identity answers (names, EIN, focus, countries and the like)
-- are columns of the organization. Once an inquiry has been submitted they are
-- kept in the same way. While the ministry revises it, submitted_at is empty:
-- the inquiry's events say it had been.
create or replace function app_private.keep_submitted_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_application_id uuid;
begin
  select a.id into v_application_id
    from public.applications a
   where a.organization_id = old.id
     and (
       exists (
         select 1 from public.inquiry_responses r
          where r.application_id = a.id and r.submitted_at is not null
       )
       or exists (
         select 1 from public.inquiry_events i
          where i.application_id = a.id and i.kind = 'submitted'
       )
     )
   order by a.created_at desc, a.id desc
   limit 1;

  if v_application_id is not null then
    insert into public.assessment_record_history
      (table_name, record_id, application_id, operation, previous)
    values
      (tg_table_name, old.id, v_application_id, 'changed', to_jsonb(old));
  end if;

  return null;
end;
$$;

revoke all on function app_private.keep_submitted_identity() from public;

drop trigger if exists organizations_keep_submitted on public.organizations;
create trigger organizations_keep_submitted
  after update on public.organizations
  for each row
  when (
    (old.legal_name, old.dba_name, old.ein, old.year_founded, old.state_of_incorporation,
     old.entity_type, old.primary_focus, old.geographic_scope, old.countries, old.website_url)
    is distinct from
    (new.legal_name, new.dba_name, new.ein, new.year_founded, new.state_of_incorporation,
     new.entity_type, new.primary_focus, new.geographic_scope, new.countries, new.website_url)
  )
  execute function app_private.keep_submitted_identity();

-- 3. Append-only -------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['staff_audit_events', 'assessment_record_history'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_append_only', t);
    execute format(
      'create trigger %I before update or delete on public.%I '
      'for each row execute function app_private.refuse_history_change()',
      t || '_append_only', t
    );
    execute format('drop trigger if exists %I on public.%I', t || '_no_truncate', t);
    execute format(
      'create trigger %I before truncate on public.%I '
      'for each statement execute function app_private.refuse_history_change()',
      t || '_no_truncate', t
    );
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
  end loop;
end $$;

-- Reviewers read the history of assessments. The history of staff accounts is
-- for administrators.
drop policy if exists "Staff can read staff audit events" on public.staff_audit_events;
create policy "Staff can read staff audit events"
  on public.staff_audit_events
  for select
  to authenticated
  using (
    app_private.current_profile_role() = 'admin'
    or (
      app_private.current_profile_role() = 'reviewer'
      and application_id is not null
    )
  );

drop policy if exists "Staff can read assessment record history" on public.assessment_record_history;
create policy "Staff can read assessment record history"
  on public.assessment_record_history
  for select
  to authenticated
  using (app_private.current_profile_role() in ('admin', 'reviewer'));

-- inquiry_events was append-only by convention. Deleting an account may still
-- clear the link to it: who acted stays in the actor_snapshot_* columns.
create or replace function app_private.refuse_inquiry_event_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.actor_id is null
     and (to_jsonb(new) - 'actor_id') = (to_jsonb(old) - 'actor_id') then
    return new;
  end if;

  raise exception 'inquiry_events is a permanent record and cannot be changed or deleted'
    using errcode = 'insufficient_privilege';
end;
$$;

revoke all on function app_private.refuse_inquiry_event_change() from public;

drop trigger if exists inquiry_events_append_only on public.inquiry_events;
create trigger inquiry_events_append_only
  before update or delete on public.inquiry_events
  for each row execute function app_private.refuse_inquiry_event_change();
drop trigger if exists inquiry_events_no_truncate on public.inquiry_events;
create trigger inquiry_events_no_truncate
  before truncate on public.inquiry_events
  for each statement execute function app_private.refuse_history_change();

-- 4. Brief history: publication, and what an approval rested on ---------------

alter table public.brief_approval_events
  add column if not exists basis jsonb;

alter table public.brief_approval_events
  drop constraint if exists brief_approval_events_event_check;
alter table public.brief_approval_events
  add constraint brief_approval_events_event_check
  check (event in (
    'approved', 'withdrawn', 'changes_requested', 'published', 'unpublished'
  ));

-- 5. One Brief per application, four levels ----------------------------------

create unique index if not exists donor_briefs_one_per_application
  on public.donor_briefs (application_id);

alter table public.donor_briefs
  drop constraint if exists donor_briefs_recommendation_level_check;
alter table public.donor_briefs
  add constraint donor_briefs_recommendation_level_check
  check (
    recommendation_level is null
    or recommendation_level in (
      'Strongly Recommended',
      'Recommended',
      'Recommended with Conditions',
      'Not Recommended'
    )
  );

-- 6. Voice Alignment: the status a reviewer confirmed (P-2) -------------------

alter table public.voice_alignment_summaries
  add column if not exists confirmed_status text,
  -- The generated_at of the synthesis the reviewer had read.
  add column if not exists confirmed_generated_at timestamptz,
  add column if not exists confirmed_at timestamptz,
  add column if not exists confirmed_by uuid references auth.users (id) on delete set null,
  add column if not exists confirmed_actor_id uuid,
  add column if not exists confirmed_actor_name text,
  add column if not exists confirmed_actor_email text,
  add column if not exists confirmed_note text;

alter table public.voice_alignment_summaries
  drop constraint if exists voice_alignment_summaries_confirmed_status_check;
alter table public.voice_alignment_summaries
  add constraint voice_alignment_summaries_confirmed_status_check
  check (
    (
      confirmed_status is null
      and confirmed_generated_at is null
      and confirmed_at is null
      and confirmed_actor_id is null
    )
    or (
      confirmed_status in ('aligned', 'partially_aligned', 'misaligned', 'insufficient_data')
      and confirmed_generated_at is not null
      and confirmed_at is not null
      and confirmed_actor_id is not null
    )
  );

-- 7. A score override needs a written reason (M-2) ---------------------------

-- override_notes reads "[category] reason".
alter table public.scores
  drop constraint if exists scores_override_needs_reason;
alter table public.scores
  add constraint scores_override_needs_reason
  check (
    (override_by is null and override_actor_id is null)
    or length(btrim(regexp_replace(coalesce(override_notes, ''), '^\[[a-z]+\]', ''))) >= 10
  );

-- 8. Uploads close at the decision (M-11) ------------------------------------

-- Null: uploads follow the decision (open before it, closed after it). Set:
-- a reviewer reopened them after the decision. Who, when and why is in
-- staff_audit_events.
alter table public.applications
  add column if not exists evidence_reopened_at timestamptz;

create or replace function app_private.organization_evidence_open(
  p_organization_id uuid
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
     where a.organization_id = p_organization_id
       and (a.decision is null or a.evidence_reopened_at is not null)
  )
$$;

revoke all on function app_private.organization_evidence_open(uuid) from public;
grant execute on function app_private.organization_evidence_open(uuid) to authenticated;

create or replace function app_private.guard_document_record()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- What a review records about a document. Everything else is the document.
  review_columns constant text[] := array[
    'reviewed', 'reviewer_id', 'review_notes',
    'reviewer_actor_id', 'reviewer_actor_name', 'reviewer_actor_email'
  ];
  v_decision text;
  v_reopened_at timestamptz;
begin
  if tg_op = 'INSERT' then
    -- The share lock makes an upload and a decision wait for each other: a
    -- document is either on record before the decision or refused after it.
    select a.decision, a.evidence_reopened_at
      into v_decision, v_reopened_at
      from public.applications a
     where a.id = new.application_id
       for share;

    if v_decision is not null and v_reopened_at is null then
      raise exception 'Document uploads are closed because SAVE has recorded its decision.'
        using errcode = 'PT403';
    end if;

    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'A submitted document is evidence and cannot be deleted.'
      using errcode = '42501';
  end if;

  -- Deleting an account may clear the link to it (uploaded_by).
  if (to_jsonb(new) - review_columns - 'uploaded_by')
       is distinct from (to_jsonb(old) - review_columns - 'uploaded_by')
     or (new.uploaded_by is not null
         and new.uploaded_by is distinct from old.uploaded_by) then
    raise exception 'A submitted document is evidence and cannot be changed.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function app_private.guard_document_record() from public;

drop trigger if exists documents_guard_record on public.documents;
create trigger documents_guard_record
  before insert or update or delete on public.documents
  for each row execute function app_private.guard_document_record();
drop trigger if exists documents_no_truncate on public.documents;
create trigger documents_no_truncate
  before truncate on public.documents
  for each statement execute function app_private.refuse_history_change();

-- The same rule as a policy, so a ministry's own session is refused before the
-- trigger, and in storage, where the file itself arrives.
drop policy if exists documents_ministry_insert_own on public.documents;
create policy documents_ministry_insert_own
  on public.documents
  for insert
  to authenticated
  with check (
    app_private.current_profile_role() = 'ministry'
    and exists (
      select 1
        from public.applications a
       where a.id = documents.application_id
         and a.organization_id = app_private.current_organization_id()
    )
    and app_private.organization_evidence_open(app_private.current_organization_id())
    and split_part(storage_path, '/', 1) = app_private.current_organization_id()::text
    and not ('..' = any (string_to_array(storage_path, '/')))
    and reviewed = false
    and reviewer_id is null
    and review_notes is null
    and reviewer_actor_id is null
    and reviewer_actor_name is null
    and reviewer_actor_email is null
  );

drop policy if exists storage_ministry_documents_ministry_insert_own on storage.objects;
create policy storage_ministry_documents_ministry_insert_own
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'ministry-documents'
    and app_private.current_profile_role() = 'ministry'
    and (storage.foldername(name))[1] = app_private.current_organization_id()::text
    and app_private.organization_evidence_open(app_private.current_organization_id())
  );
