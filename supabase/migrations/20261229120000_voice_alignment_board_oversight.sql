-- Board members answer independently whether they can challenge leadership
-- (methodology decision M-6, Linear USA-384).
--
-- What:
--   * public.voice_alignment_responses gains three nullable columns:
--     is_board_member, board_oversight_rating (1 to 5) and
--     board_oversight_explanation. Null means the question was not asked.
--   * A check keeps the answers where they belong: only an internal
--     respondent who serves on the board has a rating and an explanation, and
--     has both.
--   * The two staff policies on that table are dropped. Individual responses
--     are read and written only by SAVE server code (the service role), which
--     every existing path already uses. Requests and summaries keep their
--     staff policies.
--
-- Why: the leader rates the board's willingness to challenge leadership in the
-- Complete Application (B-7). The founder approved asking board members the
-- matching question separately, comparing the two without any scoring effect,
-- and protecting each member's answer. The server shows an individual answer
-- only to staff who have declared no conflict of interest on the assessment;
-- a table policy cannot express that rule for them, so the table has none.
--
-- Not scored, and never sent to the AI synthesis.
--
-- Non-destructive: no row is changed. Existing responses keep null in the new
-- columns. Idempotent.
--
-- Deploy order: BEFORE the app code that asks the question (it writes the new
-- columns). The code already deployed keeps working: it leaves them null and
-- uses no staff session on this table.
--
-- Rollback: usually not needed. Until a board member has answered, going back
-- to the previous app code is enough, because it works with this migration in
-- place. Once one has, that code would show the answers to all staff, so
-- export them, run the statements below (they discard them) and only then
-- deploy it:
--   alter table public.voice_alignment_responses
--     drop constraint if exists voice_alignment_responses_board_oversight_check,
--     drop column if exists board_oversight_explanation,
--     drop column if exists board_oversight_rating,
--     drop column if exists is_board_member;
--   comment on table public.voice_alignment_responses is null;
--   create policy "voice_alignment_responses_admin_reviewer_read_all"
--     on public.voice_alignment_responses for select to authenticated
--     using (app_private.current_profile_role() in ('admin', 'reviewer'));
--   create policy "voice_alignment_responses_admin_reviewer_write_all"
--     on public.voice_alignment_responses for all to authenticated
--     using (app_private.current_profile_role() in ('admin', 'reviewer'))
--     with check (app_private.current_profile_role() in ('admin', 'reviewer'));

alter table public.voice_alignment_responses
  add column if not exists is_board_member boolean,
  add column if not exists board_oversight_rating smallint,
  add column if not exists board_oversight_explanation text;

alter table public.voice_alignment_responses
  drop constraint if exists voice_alignment_responses_board_oversight_check;

alter table public.voice_alignment_responses
  add constraint voice_alignment_responses_board_oversight_check check (
    case
      when is_board_member is true then
        request_type = 'internal'
        and board_oversight_rating is not null
        and board_oversight_rating between 1 and 5
        and length(btrim(coalesce(board_oversight_explanation, ''))) > 0
      else
        board_oversight_rating is null
        and board_oversight_explanation is null
        and (is_board_member is null or request_type = 'internal')
    end
  );

comment on column public.voice_alignment_responses.is_board_member is
  'The respondent''s own answer. Null when the question was not asked.';
comment on column public.voice_alignment_responses.board_oversight_rating is
  'Board members only: able to challenge leadership, 1 to 5. Not scored.';
comment on column public.voice_alignment_responses.board_oversight_explanation is
  'Board members only: the reason for the rating. Confidential.';

drop policy if exists "voice_alignment_responses_admin_reviewer_read_all"
  on public.voice_alignment_responses;
drop policy if exists "voice_alignment_responses_admin_reviewer_write_all"
  on public.voice_alignment_responses;

comment on table public.voice_alignment_responses is
  'Confidential individual responses. No policies on purpose: read and written only by SAVE server code.';
