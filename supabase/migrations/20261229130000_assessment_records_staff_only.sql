-- SAVE's own assessment records are read by SAVE staff only (methodology
-- decisions M-4 and P-3, Linear USA-384).
--
-- What: drops the four policies that let a ministry's session read its own
-- rows in risk_flags, scores, score_components and external_checks. The staff
-- policies on those tables stay as they are.
--
-- Why: a Yes to a risk question raises an internal flag for staff, and these
-- rows carry reviewers' follow-up, override and check notes. A ministry sees
-- what SAVE shares with it: its own answers and documents, findings and
-- roadmap once shared, and its published Brief.
--
-- Non-destructive: no row is changed. Idempotent.
--
-- Deploy order: any. No page or server action reads these tables through a
-- ministry's session; the portal is served by SAVE's server code.
--
-- Rollback: recreate the four policies as in 012_rls_policies.sql.

drop policy if exists "risk_flags_ministry_read_own" on public.risk_flags;
drop policy if exists "scores_ministry_read_own" on public.scores;
drop policy if exists "score_components_ministry_read_own"
  on public.score_components;
drop policy if exists "external_checks_ministry_read_own"
  on public.external_checks;
