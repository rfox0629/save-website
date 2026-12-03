-- Ministry write boundaries, enforced by the database.
--
-- Until now a signed-in ministry could write to its own rows with FOR ALL
-- policies, so anyone holding a ministry session and the public anon key could
-- call the REST API directly and, for example:
--   * set its own application to `approved`, or clear a decision;
--   * set `organizations.library_visible`, `notes` or `assigned_reviewer_id`;
--   * edit or delete answers after submitting them;
--   * insert a document already marked `reviewed`, or one whose storage path
--     points into another organisation's folder;
--   * delete its application, answers or documents.
-- And any reviewer could write `donor_briefs` directly, including `published`,
-- `approved_by` and `approved_at`, skipping the second-reviewer gate.
--
-- The app never needs any of that. Every staff write goes through the server
-- with the service role (which RLS and these triggers do not restrict), and the
-- ministry writes below are exactly the ones the app makes:
--   applications       status only: -> inquiry_submitted once the inquiry is
--                      submitted, inquiry_approved -> vetting_submitted once the
--                      Complete Application is submitted. No insert, no delete.
--   organizations      identity fields only, and only while the inquiry is
--                      open for editing; status only to inquiry_submitted after
--                      the inquiry is submitted.
--   inquiry_responses  insert/update only while the inquiry is open for editing.
--   vetting_responses  insert/update only while the Complete Application is
--                      open (inquiry approved, not yet submitted).
--   documents          insert only, unreviewed, inside the ministry's own
--                      storage folder. No update, no delete.
--
-- The guard triggers are SECURITY DEFINER: they also fire for the server's
-- service-role writes (every staff action), and that role has no usage on
-- app_private. They return immediately unless the session is a ministry's.
--
-- Deploy order: the app change that creates a missing draft application with
-- the service role (app/actions/inquiry.ts) must be live before this runs.
-- Nothing here rewrites or deletes data.

-- 1. applications -----------------------------------------------------------

drop policy if exists "applications_ministry_write_own" on public.applications;
drop policy if exists applications_ministry_submit_own on public.applications;

create policy applications_ministry_submit_own
on public.applications
for update
to authenticated
using (
  app_private.current_profile_role() = 'ministry'
  and organization_id = app_private.current_organization_id()
)
with check (
  app_private.current_profile_role() = 'ministry'
  and organization_id = app_private.current_organization_id()
);

create or replace function app_private.guard_ministry_application_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app_private.current_profile_role() is distinct from 'ministry' then
    return new;
  end if;

  if (to_jsonb(new) - 'status' - 'updated_at')
       is distinct from (to_jsonb(old) - 'status' - 'updated_at') then
    raise exception 'A ministry can only submit its application.'
      using errcode = '42501';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'inquiry_submitted'
     and old.status in ('draft', 'inquiry_submitted', 'more_info_requested')
     and exists (
       select 1
       from public.inquiry_responses r
       where r.application_id = new.id
         and r.submitted_at is not null
     ) then
    return new;
  end if;

  if new.status = 'vetting_submitted'
     and old.status = 'inquiry_approved'
     and exists (
       select 1
       from public.vetting_responses v
       where v.application_id = new.id
         and v.submitted_at is not null
     ) then
    return new;
  end if;

  raise exception 'A ministry cannot move its application from % to %.',
    old.status, new.status
    using errcode = '42501';
end;
$$;

drop trigger if exists applications_guard_ministry_update on public.applications;

create trigger applications_guard_ministry_update
before update on public.applications
for each row
execute function app_private.guard_ministry_application_update();

-- 2. organizations ----------------------------------------------------------
-- The existing update policy (own organisation only) stays; the trigger decides
-- which columns may change and when.

create or replace function app_private.ministry_inquiry_is_editable(target_organization_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.applications a
    left join public.inquiry_responses r on r.application_id = a.id
    where a.organization_id = target_organization_id
      and (
        a.status = 'more_info_requested'
        or (a.status in ('draft', 'inquiry_submitted') and r.submitted_at is null)
      )
  )
$$;

create or replace function app_private.guard_ministry_organization_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  identity_columns constant text[] := array[
    'legal_name',
    'dba_name',
    'ein',
    'year_founded',
    'state_of_incorporation',
    'entity_type',
    'primary_focus',
    'geographic_scope',
    'countries',
    'website_url'
  ];
begin
  if app_private.current_profile_role() is distinct from 'ministry' then
    return new;
  end if;

  -- Everything outside the identity fields and status is SAVE's to set.
  if (to_jsonb(new) - identity_columns - 'status' - 'updated_at')
       is distinct from (to_jsonb(old) - identity_columns - 'status' - 'updated_at') then
    raise exception 'A ministry can only edit its own identity details.'
      using errcode = '42501';
  end if;

  if (to_jsonb(new) - 'status' - 'updated_at')
       is distinct from (to_jsonb(old) - 'status' - 'updated_at')
     and not app_private.ministry_inquiry_is_editable(new.id) then
    raise exception 'The inquiry has been submitted and can no longer be edited.'
      using errcode = '42501';
  end if;

  if new.status is distinct from old.status
     and not (
       new.status = 'inquiry_submitted'
       and exists (
         select 1
         from public.applications a
         join public.inquiry_responses r on r.application_id = a.id
         where a.organization_id = new.id
           and a.status = 'inquiry_submitted'
           and r.submitted_at is not null
       )
     ) then
    raise exception 'A ministry cannot set its organisation status to %.', new.status
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists organizations_guard_ministry_update on public.organizations;

create trigger organizations_guard_ministry_update
before update on public.organizations
for each row
execute function app_private.guard_ministry_organization_update();

-- 3. inquiry_responses ------------------------------------------------------
-- In an UPDATE policy, USING sees the row as it is and WITH CHECK the row as it
-- would become, so `submitted_at` in USING is the stored value.

drop policy if exists "inquiry_responses_ministry_write_own" on public.inquiry_responses;
drop policy if exists inquiry_responses_ministry_insert_open on public.inquiry_responses;
drop policy if exists inquiry_responses_ministry_update_open on public.inquiry_responses;

create policy inquiry_responses_ministry_insert_open
on public.inquiry_responses
for insert
to authenticated
with check (
  app_private.current_profile_role() = 'ministry'
  and exists (
    select 1
    from public.applications a
    where a.id = inquiry_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and a.status in ('draft', 'inquiry_submitted', 'more_info_requested')
  )
);

create policy inquiry_responses_ministry_update_open
on public.inquiry_responses
for update
to authenticated
using (
  app_private.current_profile_role() = 'ministry'
  and exists (
    select 1
    from public.applications a
    where a.id = inquiry_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and (
        a.status = 'more_info_requested'
        or (
          a.status in ('draft', 'inquiry_submitted')
          and inquiry_responses.submitted_at is null
        )
      )
  )
)
with check (
  app_private.current_profile_role() = 'ministry'
  and exists (
    select 1
    from public.applications a
    where a.id = inquiry_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and a.status in ('draft', 'inquiry_submitted', 'more_info_requested')
  )
);

-- 4. vetting_responses ------------------------------------------------------

drop policy if exists "vetting_responses_ministry_write_own" on public.vetting_responses;
drop policy if exists vetting_responses_ministry_insert_open on public.vetting_responses;
drop policy if exists vetting_responses_ministry_update_open on public.vetting_responses;

create policy vetting_responses_ministry_insert_open
on public.vetting_responses
for insert
to authenticated
with check (
  app_private.current_profile_role() = 'ministry'
  and exists (
    select 1
    from public.applications a
    where a.id = vetting_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and a.status = 'inquiry_approved'
  )
);

create policy vetting_responses_ministry_update_open
on public.vetting_responses
for update
to authenticated
using (
  app_private.current_profile_role() = 'ministry'
  and vetting_responses.submitted_at is null
  and exists (
    select 1
    from public.applications a
    where a.id = vetting_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and a.status = 'inquiry_approved'
  )
)
with check (
  app_private.current_profile_role() = 'ministry'
  and exists (
    select 1
    from public.applications a
    where a.id = vetting_responses.application_id
      and a.organization_id = app_private.current_organization_id()
      and a.status = 'inquiry_approved'
  )
);

-- 5. documents --------------------------------------------------------------
-- The server signs download links with the service role, so a row whose
-- storage_path points into another organisation's folder would hand that
-- organisation's file to whoever inserted it. The path must start with the
-- ministry's own organisation id, exactly as the storage policies require.

drop policy if exists "documents_ministry_write_own" on public.documents;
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
  and split_part(storage_path, '/', 1) = app_private.current_organization_id()::text
  and not ('..' = any (string_to_array(storage_path, '/')))
  and reviewed = false
  and reviewer_id is null
  and review_notes is null
  and reviewer_actor_id is null
  and reviewer_actor_name is null
  and reviewer_actor_email is null
);

-- 6. donor_briefs -----------------------------------------------------------
-- Brief edits, approval and publication all go through server routes that
-- enforce author != approver and the publish gate, using the service role.
-- Staff keep read access; direct writes with a staff session are removed.

drop policy if exists "donor_briefs_admin_reviewer_write_all" on public.donor_briefs;

-- 7. Storage limits ---------------------------------------------------------
-- The upload forms already refuse anything but a PDF of 10 MB or less; the
-- bucket now refuses it too.

update storage.buckets
set file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf']
where id = 'ministry-documents';

-- 8. Advisor findings -------------------------------------------------------

revoke execute on function public.set_document_uploader() from public, anon, authenticated;

alter function public.set_updated_at() set search_path = '';
