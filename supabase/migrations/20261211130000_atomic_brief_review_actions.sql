-- Atomic Brief review actions: approve, send back, withdraw.
--
-- What: three functions, each of which changes a Brief's review state AND
-- writes its permanent history event (brief_approval_events) in a single
-- transaction:
--   * public.brief_approve           approved state + 'approved' event
--   * public.brief_send_back         changes-requested state + event
--   * public.brief_withdraw_approval cleared approval, unpublished + 'withdrawn' event
--
-- Why: founder requirement that a failed history write must never leave a
-- Brief approved (or sent back, or withdrawn) without its history record.
-- The app previously made two separate API calls (update the Brief, then
-- insert the event); if the second failed, the first had already happened.
-- Inside one function, any error rolls back both writes.
--
-- The approve function also re-checks, under a row lock, that the version
-- belongs to the Brief, that its content hash is the one the reviewer saw,
-- and that the approver is not the Brief's author (defence in depth: the
-- server already enforces these before calling).
--
-- Access: callable only by the service role (the server, after its own role
-- and declaration checks). Execute is revoked from public, anon and
-- authenticated, so no signed-in session can call these through the API.
--
-- Non-destructive: creates functions only; no table or row changes.
-- Idempotent: create or replace; grants are re-stated.
--
-- Deploy order: after 20261211120000_brief_versions_and_declarations (in
-- production as version 20261210171249), and BEFORE the app code that calls
-- these functions.

create or replace function public.brief_approve(
  p_brief_id uuid,
  p_version_id uuid,
  p_expected_hash text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_email text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_brief public.donor_briefs%rowtype;
  v_event_id uuid;
  v_now timestamptz := now();
begin
  if p_actor_id is null then
    raise exception 'An approval needs the approving reviewer.';
  end if;

  select * into v_brief from public.donor_briefs where id = p_brief_id for update;
  if not found then
    raise exception 'Brief % not found.', p_brief_id;
  end if;

  if coalesce(v_brief.generated_actor_id, v_brief.generated_by) is null
     or v_brief.generated_actor_id = p_actor_id
     or v_brief.generated_by = p_actor_id then
    raise exception 'The author of a Brief cannot be its second reviewer.';
  end if;

  perform 1 from public.brief_versions
   where id = p_version_id
     and brief_id = p_brief_id
     and content_hash = p_expected_hash;
  if not found then
    raise exception 'The Brief changed while it was being reviewed.';
  end if;

  update public.donor_briefs set
    approved_at = v_now,
    approved_by = p_actor_id,
    approved_version_id = p_version_id,
    approved_actor_id = p_actor_id,
    approved_actor_name = p_actor_name,
    approved_actor_email = p_actor_email,
    review_note = null,
    review_outcome = 'approved',
    reviewed_at = v_now,
    reviewed_by = p_actor_id,
    reviewed_actor_id = p_actor_id,
    reviewed_actor_name = p_actor_name,
    reviewed_actor_email = p_actor_email
  where id = p_brief_id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    (p_brief_id, v_brief.application_id, p_version_id, 'approved', p_actor_id, p_actor_name, p_actor_email, null)
  returning id into v_event_id;

  return v_event_id;
end;
$$;

create or replace function public.brief_send_back(
  p_brief_id uuid,
  p_version_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_email text,
  p_note text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_brief public.donor_briefs%rowtype;
  v_event_id uuid;
  v_now timestamptz := now();
begin
  if p_actor_id is null then
    raise exception 'A send-back needs the reviewer.';
  end if;
  if p_note is null or length(btrim(p_note)) = 0 then
    raise exception 'A send-back needs a note for the author.';
  end if;

  select * into v_brief from public.donor_briefs where id = p_brief_id for update;
  if not found then
    raise exception 'Brief % not found.', p_brief_id;
  end if;

  perform 1 from public.brief_versions where id = p_version_id and brief_id = p_brief_id;
  if not found then
    raise exception 'The version does not belong to this Brief.';
  end if;

  update public.donor_briefs set
    approved_at = null,
    approved_by = null,
    approved_version_id = null,
    published = false,
    review_note = p_note,
    review_outcome = 'changes_requested',
    reviewed_at = v_now,
    reviewed_by = p_actor_id,
    reviewed_actor_id = p_actor_id,
    reviewed_actor_name = p_actor_name,
    reviewed_actor_email = p_actor_email
  where id = p_brief_id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    (p_brief_id, v_brief.application_id, p_version_id, 'changes_requested', p_actor_id, p_actor_name, p_actor_email, p_note)
  returning id into v_event_id;

  return v_event_id;
end;
$$;

-- Returns {"revoked": bool, "was_published": bool}. A Brief that is not
-- approved is left alone and gets no event (nothing was withdrawn).
create or replace function public.brief_withdraw_approval(
  p_brief_id uuid,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_email text,
  p_reason text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_brief public.donor_briefs%rowtype;
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'A withdrawal needs a reason.';
  end if;

  select * into v_brief from public.donor_briefs where id = p_brief_id for update;
  if not found then
    raise exception 'Brief % not found.', p_brief_id;
  end if;

  if v_brief.approved_by is null then
    return jsonb_build_object('revoked', false, 'was_published', false);
  end if;

  update public.donor_briefs set
    approved_at = null,
    approved_by = null,
    approved_version_id = null,
    published = false,
    review_note = null,
    review_outcome = null
  where id = p_brief_id;

  insert into public.brief_approval_events
    (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
  values
    (p_brief_id, v_brief.application_id, v_brief.approved_version_id, 'withdrawn', p_actor_id, p_actor_name, p_actor_email, p_reason);

  return jsonb_build_object('revoked', true, 'was_published', coalesce(v_brief.published, false));
end;
$$;

revoke all on function public.brief_approve(uuid, uuid, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.brief_send_back(uuid, uuid, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.brief_withdraw_approval(uuid, uuid, text, text, text) from public, anon, authenticated;

grant execute on function public.brief_approve(uuid, uuid, text, uuid, text, text) to service_role;
grant execute on function public.brief_send_back(uuid, uuid, uuid, text, text, text) to service_role;
grant execute on function public.brief_withdraw_approval(uuid, uuid, text, text, text) to service_role;
