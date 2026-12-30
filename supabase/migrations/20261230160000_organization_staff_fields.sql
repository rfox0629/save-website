-- A ministry's session reads its organization's own details, not the fields
-- SAVE keeps about it (Linear USA-381; founder decision P-3).
--
-- What: a signed-in session may read the identity details, status and dates of
-- the organizations its row rules allow. SAVE's internal notes, the assigned
-- reviewer and the donor-library setting are read by the server only.
--
-- Why: those fields are SAVE's working record, and what a page leaves out is
-- not protected by the page.
--
-- Non-destructive: grants only. No row is changed. Idempotent.
--
-- Deploy order: after 20261230150000_ministry_confidentiality_and_disclosures,
-- and AFTER the app code that names the columns it reads is live. Earlier code
-- reads the whole row when a ministry opens its Complete Application, and that
-- page would fail.

revoke select on public.organizations from authenticated;

grant select (id, created_at, updated_at, legal_name, dba_name, ein,
              year_founded, state_of_incorporation, entity_type, primary_focus,
              geographic_scope, countries, website_url, status)
  on public.organizations to authenticated;
