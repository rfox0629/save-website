-- Remove the SAVE Pilot Test Ministry and its pilot accounts.
--
-- What: deletes the fictional "SAVE Pilot Test Ministry" organisation used for
-- the Phase B disposable assessment (docs/disposable-pilot-ledger.md), every
-- record of its assessment, and the three accounts that existed only for that
-- pilot (pilot ministry, pilot admin, pilot reviewer). Their sign-in
-- identities and sessions go with the auth users.
--
-- Why: the founder retired the pilot so that USA Missionaries is the first real
-- ministry in the production assessment queue. Fictional test ministries now
-- live only in isolated test environments (local Supabase, CI).
--
-- Not touched: USA Missionaries, staff and donor accounts, the Platform Preview
-- and public preview tables. The pilot's six test documents were removed from
-- storage through the Storage dashboard before this migration.
--
-- Deploy order: after PR #65 (no app code refers to the pilot). Production was
-- backed up and the removal and its rollback rehearsed on a local copy first.
--
-- Idempotent: every statement is keyed on fixed ids and deletes nothing on a
-- second run or in a database that never held the pilot.

delete from public.score_components
where score_id in (
  select id from public.scores
  where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc'
);

delete from public.scores where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.external_checks where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.risk_flags where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.reviewer_notes where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.roadmap_items where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.diligence_engagements where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.voice_alignment_responses where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.voice_alignment_requests where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.voice_alignment_summaries where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.donor_briefs where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.documents where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.inquiry_events where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.inquiry_responses where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.vetting_responses where application_id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';
delete from public.applications where id = 'a0ae133d-197c-4467-a7a4-5cb83c90a2dc';

delete from public.profiles where id in (
  'c35b4bef-1337-44f0-bcae-d318c6c0698a',
  'ad794b54-e1f6-41b9-9481-9e920035f71d',
  'cccccccc-0000-4000-8000-00000000c001'
);
delete from public.organizations where id = 'f3c7a952-b741-499f-b32b-b2bee846b420';

delete from auth.users where id in (
  'c35b4bef-1337-44f0-bcae-d318c6c0698a',
  'ad794b54-e1f6-41b9-9481-9e920035f71d',
  'cccccccc-0000-4000-8000-00000000c001'
);
