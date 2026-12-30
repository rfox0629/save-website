-- A signed-in session reaches only what the app needs it to, and a disclosed
-- risk is always explained (Linear USA-381; founder decisions P-3, M-4).
--
-- What:
--   * A ministry's own session reads its applications and documents without
--     the columns SAVE keeps for itself: reviewer notes, the AI summary, the
--     decision's notes and author, exceptions and staff identities.
--   * The ministry read rules on Briefs, reviewer notes and roadmap items are
--     removed. The portal shows a ministry its findings through the server,
--     which picks the fields.
--   * Staff act through the server only. The rules that let a staff session
--     write evidence, notes, files or accounts directly are removed, and so is
--     direct reading of staff records and stored files: every change and every
--     opened document goes through the code that records it.
--   * A visitor who is not signed in can read the public preview switch and
--     nothing else. New tables start closed to visitors and signed-in users.
--   * An inquiry or Complete Application cannot be submitted while a Yes to a
--     risk question has no explanation (10 to 1,000 characters, as the form
--     asks). Drafts can be saved unfinished. Answers already submitted are
--     left exactly as they are.
--
-- Why: anyone signed in can call the database with their own session, so what
-- a page leaves out is not protected by the page. The rules now say so in the
-- one place every request passes.
--
-- Access after this change, for a signed-in session (row rules still apply):
--   applications        read id, organization, status, dates; change status
--   documents           read name, type, path, size, date, reviewed; add
--   inquiry_responses   read, add, change (its own, while open)
--   vetting_responses   read, add, change (its own, while open)
--   organizations       read (narrowed by the next change); change identity
--   profiles            read its own
--   everything else     nothing
--
-- Non-destructive: grants, rules and two triggers. No row is changed.
-- Idempotent. Applied again after 20261230160000, it reopens the organization
-- columns which that change closes: apply that one again too.
--
-- Deploy order: after 20261230140000_staff_accounts_and_two_step_sign_in. The
-- app code already deployed keeps working.

-- 1. Start from nothing -------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;

grant select on public.public_preview to anon, authenticated;

-- 2. What a signed-in session needs -------------------------------------------

grant select (id, organization_id, status, created_at, updated_at)
  on public.applications to authenticated;
grant update (status) on public.applications to authenticated;

grant select (id, application_id, document_type, file_name, storage_path,
              file_size_bytes, uploaded_at, reviewed)
  on public.documents to authenticated;
-- The review columns are named by the upload form, always empty, and the
-- insert rule refuses anything else.
grant insert (application_id, document_type, file_name, storage_path,
              file_size_bytes, uploaded_by, reviewed, reviewer_id, review_notes)
  on public.documents to authenticated;

grant select, insert, update on public.inquiry_responses to authenticated;
grant select, insert, update on public.vetting_responses to authenticated;

grant select on public.organizations to authenticated;
grant update (legal_name, dba_name, ein, year_founded, state_of_incorporation,
              entity_type, primary_focus, geographic_scope, countries,
              website_url, status)
  on public.organizations to authenticated;

grant select on public.profiles to authenticated;

-- 3. Rules nobody needs -------------------------------------------------------

drop policy if exists donor_briefs_ministry_read_own_published on public.donor_briefs;
drop policy if exists reviewer_notes_ministry_read_shared_own on public.reviewer_notes;
drop policy if exists roadmap_items_ministry_read_shared_own on public.roadmap_items;

drop policy if exists documents_admin_reviewer_write_all on public.documents;
drop policy if exists external_checks_admin_reviewer_write_all on public.external_checks;
drop policy if exists diligence_engagements_admin_reviewer_write_all on public.diligence_engagements;
drop policy if exists reviewer_notes_admin_reviewer_write_all on public.reviewer_notes;
drop policy if exists roadmap_items_admin_reviewer_write_all on public.roadmap_items;
drop policy if exists voice_alignment_requests_admin_reviewer_write_all on public.voice_alignment_requests;
drop policy if exists voice_alignment_summaries_admin_reviewer_write_all on public.voice_alignment_summaries;
drop policy if exists donor_requests_admin_write_all on public.donor_requests;

drop policy if exists profiles_admin_manage on public.profiles;
drop policy if exists profiles_users_update_own on public.profiles;

drop policy if exists storage_ministry_documents_admin_reviewer_write_all on storage.objects;
drop policy if exists storage_ministry_documents_admin_reviewer_read_all on storage.objects;

-- 4. A disclosed risk is explained --------------------------------------------

create or replace function app_private.require_disclosure_explanations()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- The three questions, as in lib/risk-disclosures.ts. The Complete
  -- Application asks them again as recent_* when the inquiry answered them
  -- before they named a time period.
  v_questions constant jsonb := '{
    "legal_action": "Legal action",
    "moral_failure": "Moral failure",
    "financial_investigation": "Financial investigation"
  }';
  v_new jsonb := to_jsonb(new);
  v_old jsonb;
  v_field text;
  v_answer text;
  v_details text;
begin
  -- A draft may be unfinished.
  if new.submitted_at is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and old.submitted_at is not null then
    v_old := to_jsonb(old);
  end if;

  for v_field in select jsonb_object_keys(v_questions) loop
    if tg_table_name = 'inquiry_responses' then
      v_answer := v_new ->> v_field;
      v_details := v_new -> 'raw_data' ->> (v_field || '_details');

      -- Already submitted, and not touched: history, never held to a rule
      -- that came later.
      continue when v_old is not null
        and v_answer is not distinct from v_old ->> v_field
        and v_details is not distinct from
            v_old -> 'raw_data' ->> (v_field || '_details');
    else
      v_answer := v_new -> 'raw_data' ->> ('recent_' || v_field);
      v_details := v_new -> 'raw_data' ->> ('recent_' || v_field || '_details');

      continue when v_old is not null
        and v_answer is not distinct from
            v_old -> 'raw_data' ->> ('recent_' || v_field)
        and v_details is not distinct from
            v_old -> 'raw_data' ->> ('recent_' || v_field || '_details');
    end if;

    continue when lower(coalesce(v_answer, '')) not in ('true', 'yes');

    if char_length(regexp_replace(coalesce(v_details, ''), '^\s+|\s+$', '', 'g'))
         not between 10 and 1000 then
      raise exception using errcode = 'PT400',
        message = (v_questions ->> v_field)
          || ': explain your Yes answer in 10 to 1,000 characters: what happened, when, and where it stands now.';
    end if;
  end loop;

  return new;
end;
$$;

revoke all on function app_private.require_disclosure_explanations() from public;

drop trigger if exists inquiry_responses_explain_disclosures on public.inquiry_responses;
create trigger inquiry_responses_explain_disclosures
  before insert or update on public.inquiry_responses
  for each row execute function app_private.require_disclosure_explanations();

drop trigger if exists vetting_responses_explain_disclosures on public.vetting_responses;
create trigger vetting_responses_explain_disclosures
  before insert or update on public.vetting_responses
  for each row execute function app_private.require_disclosure_explanations();
