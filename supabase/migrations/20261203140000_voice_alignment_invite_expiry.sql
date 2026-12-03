-- Voice Alignment invitations expire.
--
-- What: adds voice_alignment_requests.expires_at, set to 30 days after an
-- invitation is created, and a trigger that refuses a response to an
-- invitation once it has expired.
--
-- Why: the link in an invitation is the only thing a respondent holds, and
-- until now it stayed valid indefinitely. The app refuses expired links on
-- /voice-alignment/[token] and its API; this makes the database refuse them
-- too, whichever path a response takes.
--
-- Existing invitations: each gets 30 days from when it was created, but never
-- less than 14 days from when this migration runs, so a reference who has the
-- link open is not cut off by the deploy. Invitations already answered get the
-- same value; it has no effect on them.
--
-- Deploy order: the app change that reads expires_at (refusing expired links,
-- showing expiry to staff) treats a missing column as "no expiry recorded", so
-- it is safe to deploy first, which is the expected order. Nothing here
-- rewrites or deletes existing data beyond filling the new column.
--
-- Rollback:
--   drop trigger if exists voice_alignment_responses_guard_expiry
--     on public.voice_alignment_responses;
--   drop function if exists app_private.guard_voice_alignment_response_expiry();
--   alter table public.voice_alignment_requests drop column if exists expires_at;

alter table public.voice_alignment_requests
  add column if not exists expires_at timestamptz;

update public.voice_alignment_requests
set expires_at = greatest(
  created_at + interval '30 days',
  now() + interval '14 days'
)
where expires_at is null;

alter table public.voice_alignment_requests
  alter column expires_at set default (now() + interval '30 days'),
  alter column expires_at set not null;

comment on column public.voice_alignment_requests.expires_at is
  'After this time the invitation link no longer accepts a response.';

create or replace function app_private.guard_voice_alignment_response_expiry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation_expires_at timestamptz;
begin
  select r.expires_at
  into invitation_expires_at
  from public.voice_alignment_requests r
  where r.id = new.request_id;

  if invitation_expires_at is not null and invitation_expires_at <= now() then
    raise exception 'This Voice Alignment invitation has expired.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke execute on function app_private.guard_voice_alignment_response_expiry()
  from public, anon, authenticated;

drop trigger if exists voice_alignment_responses_guard_expiry
  on public.voice_alignment_responses;

create trigger voice_alignment_responses_guard_expiry
before insert on public.voice_alignment_responses
for each row
execute function app_private.guard_voice_alignment_response_expiry();
