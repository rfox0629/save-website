-- Remove the New City Fellowship demonstration ministry.
--
-- What: deletes the sample ministry that 20260409113000_seed_new_city_fellowship
-- created, and only that: organization 11111111-1111-4111-8111-111111111111,
-- its application 22222222-2222-4222-8222-222222222222, and the rows that
-- belong to that application (its score and score components, external checks,
-- inquiry and Complete Application responses, Voice Alignment summary and
-- draft Brief). No other ministry, account, document or preview link refers to
-- it. Every table that points at these rows deletes with them (on delete
-- cascade), so nothing is left behind.
--
-- Why: it is demonstration data, but in production it sat in the real staff
-- queue as an application under review, with a draft Brief, beside real
-- ministries. The founder confirmed it is not a real ministry and asked for it
-- to be removed.
--
-- Deploy order: the app stops reading these records in the same change (the
-- staff "Viewing as: Ministry" mode that displayed them is removed). Applying
-- this first is safe: until that code deploys, the old ministry view sends a
-- staff member back to the queue when the record is missing.
--
-- Idempotent: rows that are already gone are simply not deleted. The seed
-- migration stays in history, so a database built from scratch creates the
-- sample and this migration removes it again.

delete from public.score_components
 where score_id in (
   select id from public.scores
    where application_id = '22222222-2222-4222-8222-222222222222'
 );

delete from public.scores
 where application_id = '22222222-2222-4222-8222-222222222222';

delete from public.external_checks
 where application_id = '22222222-2222-4222-8222-222222222222';

delete from public.inquiry_responses
 where application_id = '22222222-2222-4222-8222-222222222222';

delete from public.vetting_responses
 where application_id = '22222222-2222-4222-8222-222222222222';

delete from public.voice_alignment_summaries
 where application_id = '22222222-2222-4222-8222-222222222222'
    or organization_id = '11111111-1111-4111-8111-111111111111';

delete from public.donor_briefs
 where application_id = '22222222-2222-4222-8222-222222222222';

delete from public.applications
 where id = '22222222-2222-4222-8222-222222222222';

delete from public.organizations
 where id = '11111111-1111-4111-8111-111111111111';
