-- Voice Alignment updates and Brief edits withdraw approval atomically; an
-- approval must name the Brief's latest version (Linear USA-380).
--
-- What:
--   * public.brief_save_edit (new): saves the author's donor-facing fields,
--     records the new version, and withdraws an approval that no longer
--     names the latest version, with its history event, in ONE transaction.
--   * public.voice_alignment_record_summary (new): saves a new Voice
--     Alignment synthesis, records the Brief version it produces, and
--     withdraws the approval if the status changed or the approved version is
--     no longer the latest, with its history event, in ONE transaction. The
--     AI call happens before, outside the transaction.
--   * public.brief_approve (replaced, same signature and grants): also refuses
--     a version that is not the Brief's latest.
--
-- Why: founder requirement that a material change can never leave an
-- outdated assessment represented as current or approved.
--   1. The synthesis route saved first and withdrew afterwards in a separate
--      call: if the withdrawal failed, a Brief stayed approved (and published)
--      on a Voice Alignment status that had changed.
--   2. An author's edit and a reviewer's approval could interleave: the
--      reviewer approved version N after the author's withdrawal check but
--      before the author's version N+1 was recorded, leaving "Approved" on N
--      while the Brief had moved to N+1.
--
-- Lock order (all three take the donor_briefs row lock FOR UPDATE first):
--   * edit/synthesis commits first -> the newer version exists -> a later
--     brief_approve on the older version is refused (not the latest).
--   * approval commits first -> brief_save_edit / the synthesis sees an
--     approval that does not name the new latest version and withdraws it,
--     in the same transaction as the change.
--   * any error (including a failed history write) rolls back the change, the
--     version and the withdrawal together: nothing is saved half-way.
--   * the server builds the new Brief document before the lock is taken, so
--     both new functions take the latest version id the document was built
--     on and refuse (retry) if another change recorded a version in between:
--     a version is never recorded from stale content.
--
-- Access: service role only (server code, after its own role and
-- declaration checks). Execute revoked from public, anon and authenticated.
--
-- Non-destructive: functions only; no table, column or row changes.
-- Idempotent: create or replace; grants are re-stated.
--
-- Deploy order: after 20261211130000_atomic_brief_review_actions, and BEFORE
-- the app code that calls brief_save_edit and voice_alignment_record_summary.
-- The stricter brief_approve is compatible with the code already deployed
-- (it always approves the version it has just made the latest).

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
  v_latest_id uuid;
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

  -- Only the latest version can be approved: a newer one means the Brief
  -- changed after the reviewer read it.
  select id into v_latest_id from public.brief_versions
   where brief_id = p_brief_id
   order by version desc
   limit 1;
  if v_latest_id is distinct from p_version_id then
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

-- Saves the author's edit of an existing Brief. p_fields holds only the
-- donor-facing and publication columns below (anything else is refused);
-- p_document and p_hash are the Brief as donors would read it AFTER the edit,
-- built by the server from the same fields on top of p_expected_version_id
-- (the latest version it read; null when the Brief has none). Returns
-- {"version_id", "version", "version_created", "revoked", "was_published"}.
create or replace function public.brief_save_edit(
  p_brief_id uuid,
  p_expected_version_id uuid,
  p_fields jsonb,
  p_document jsonb,
  p_hash text,
  p_reason text,
  p_actor_id uuid,
  p_actor_name text,
  p_actor_email text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_brief public.donor_briefs%rowtype;
  v_new public.donor_briefs%rowtype;
  v_latest public.brief_versions%rowtype;
  v_created boolean := false;
  v_revoked boolean := false;
  v_unknown text;
  v_allowed constant text[] := array[
    'cautions', 'commendations', 'generated_at', 'generated_by',
    'generated_actor_id', 'generated_actor_name', 'generated_actor_email',
    'headline', 'include_voice_alignment', 'ministry_description',
    'pdf_path', 'published', 'published_at', 'recommendation_level', 'slug',
    'voice_alignment_statement'
  ];
begin
  if p_fields is null or jsonb_typeof(p_fields) <> 'object' then
    raise exception 'An edit needs its fields.';
  end if;
  select string_agg(k, ', ') into v_unknown
    from jsonb_object_keys(p_fields) k
   where k <> all (v_allowed);
  if v_unknown is not null then
    raise exception 'These Brief fields cannot be saved here: %.', v_unknown;
  end if;
  if p_document is null or p_hash is null or p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'An edit needs the Brief document and its hash.';
  end if;
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'An edit needs a reason for its version.';
  end if;

  select * into v_brief from public.donor_briefs where id = p_brief_id for update;
  if not found then
    raise exception 'Brief % not found.', p_brief_id;
  end if;

  select * into v_latest from public.brief_versions
   where brief_id = p_brief_id
   order by version desc
   limit 1;
  if v_latest.id is distinct from p_expected_version_id then
    raise exception 'The Brief changed while it was being saved. Reload it and try again.';
  end if;

  v_new := jsonb_populate_record(v_brief, p_fields);

  update public.donor_briefs set
    cautions = v_new.cautions,
    commendations = v_new.commendations,
    generated_at = v_new.generated_at,
    generated_by = v_new.generated_by,
    generated_actor_id = v_new.generated_actor_id,
    generated_actor_name = v_new.generated_actor_name,
    generated_actor_email = v_new.generated_actor_email,
    headline = v_new.headline,
    include_voice_alignment = v_new.include_voice_alignment,
    ministry_description = v_new.ministry_description,
    pdf_path = v_new.pdf_path,
    published = v_new.published,
    published_at = v_new.published_at,
    recommendation_level = v_new.recommendation_level,
    slug = v_new.slug,
    voice_alignment_statement = v_new.voice_alignment_statement
  where id = p_brief_id;

  if v_latest.id is null or v_latest.content_hash <> p_hash then
    insert into public.brief_versions
      (brief_id, application_id, version, content, content_hash,
       created_by, created_actor_name, created_actor_email, reason)
    values
      (p_brief_id, v_brief.application_id, coalesce(v_latest.version, 0) + 1,
       p_document, p_hash, p_actor_id, p_actor_name, p_actor_email, p_reason)
    returning * into v_latest;
    v_created := true;
  end if;

  -- An approval covers one version. If that is no longer the latest, the
  -- approval no longer describes the Brief: withdraw it here, with its event.
  if v_brief.approved_by is not null
     and v_brief.approved_version_id is distinct from v_latest.id then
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
      (p_brief_id, v_brief.application_id, v_brief.approved_version_id, 'withdrawn',
       null, null, null, p_reason);
    v_revoked := true;
  end if;

  return jsonb_build_object(
    'version_id', v_latest.id,
    'version', v_latest.version,
    'version_created', v_created,
    'revoked', v_revoked,
    'was_published', v_revoked and coalesce(v_brief.published, false)
  );
end;
$$;

-- Saves a new Voice Alignment synthesis for an application. p_brief_id is
-- the application's latest Brief as the server read it (null: none), and
-- p_expected_version_id that Brief's latest version (null: none);
-- p_document and p_hash are that Brief as donors would read it WITH the new
-- status (null when there is no Brief). Returns
-- {"status_changed", "previous_status", "version_id", "revoked", "was_published"}.
create or replace function public.voice_alignment_record_summary(
  p_application_id uuid,
  p_summary jsonb,
  p_status text,
  p_brief_id uuid,
  p_expected_version_id uuid,
  p_document jsonb,
  p_hash text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_org uuid;
  v_brief public.donor_briefs%rowtype;
  v_has_brief boolean;
  v_previous text;
  v_changed boolean;
  v_latest public.brief_versions%rowtype;
  v_revoked boolean := false;
  v_reason text;
begin
  if p_status is null
     or p_status not in ('aligned', 'partially_aligned', 'misaligned', 'insufficient_data') then
    raise exception 'Unknown Voice Alignment status.';
  end if;
  if p_summary is null or jsonb_typeof(p_summary) <> 'object' then
    raise exception 'A Voice Alignment synthesis needs its content.';
  end if;
  if p_hash is not null and p_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'The Brief hash is not valid.';
  end if;

  select organization_id into v_org from public.applications where id = p_application_id;
  if not found then
    raise exception 'Application % not found.', p_application_id;
  end if;

  -- Lock order: the Brief first (as approve, send back, withdraw and edit do),
  -- then the synthesis row.
  select * into v_brief from public.donor_briefs
   where application_id = p_application_id
   order by generated_at desc nulls last
   limit 1
   for update;
  v_has_brief := found;

  if (v_has_brief and v_brief.id is distinct from p_brief_id)
     or (not v_has_brief and p_brief_id is not null) then
    raise exception 'The Brief changed while the synthesis was being saved. Try again.';
  end if;
  if v_has_brief and (p_document is null or p_hash is null) then
    raise exception 'The Brief document is needed to save the synthesis.';
  end if;

  select status into v_previous from public.voice_alignment_summaries
   where application_id = p_application_id
   for update;

  v_changed := v_previous is distinct from p_status;

  insert into public.voice_alignment_summaries
    (application_id, organization_id, summary, status, generated_at)
  values
    (p_application_id, v_org, p_summary, p_status, timezone('utc', now()))
  on conflict (application_id) do update set
    organization_id = excluded.organization_id,
    summary = excluded.summary,
    status = excluded.status,
    generated_at = excluded.generated_at;

  if not v_has_brief then
    return jsonb_build_object(
      'status_changed', v_changed,
      'previous_status', v_previous,
      'version_id', null,
      'revoked', false,
      'was_published', false
    );
  end if;

  v_reason := format('the Voice Alignment status changed (%s to %s)',
                     coalesce(v_previous, 'none'), p_status);

  select * into v_latest from public.brief_versions
   where brief_id = v_brief.id
   order by version desc
   limit 1;
  if v_latest.id is distinct from p_expected_version_id then
    raise exception 'The Brief changed while the synthesis was being saved. Try again.';
  end if;

  -- The Brief reads differently with the new status (it moves the tier when
  -- the Brief includes Voice Alignment): record that as its latest version.
  if (v_latest.id is null or v_latest.content_hash <> p_hash) then
    insert into public.brief_versions
      (brief_id, application_id, version, content, content_hash,
       created_by, created_actor_name, created_actor_email, reason)
    values
      (v_brief.id, p_application_id, coalesce(v_latest.version, 0) + 1,
       p_document, p_hash, null, null, null,
       case when v_changed then v_reason else 'Voice Alignment synthesis updated' end)
    returning * into v_latest;
  end if;

  -- Founder decision F-7: a changed status is a material finding. Also
  -- withdraw an approval that no longer names the latest version.
  if v_brief.approved_by is not null
     and (v_changed or v_brief.approved_version_id is distinct from v_latest.id) then
    update public.donor_briefs set
      approved_at = null,
      approved_by = null,
      approved_version_id = null,
      published = false,
      review_note = null,
      review_outcome = null
    where id = v_brief.id;

    insert into public.brief_approval_events
      (brief_id, application_id, version_id, event, actor_id, actor_name, actor_email, reason)
    values
      (v_brief.id, p_application_id, v_brief.approved_version_id, 'withdrawn',
       null, null, null,
       case when v_changed then v_reason else 'the Brief changed with the new Voice Alignment synthesis' end);
    v_revoked := true;
  end if;

  return jsonb_build_object(
    'status_changed', v_changed,
    'previous_status', v_previous,
    'version_id', v_latest.id,
    'revoked', v_revoked,
    'was_published', v_revoked and coalesce(v_brief.published, false)
  );
end;
$$;

revoke all on function public.brief_approve(uuid, uuid, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.brief_save_edit(uuid, uuid, jsonb, jsonb, text, text, uuid, text, text) from public, anon, authenticated;
revoke all on function public.voice_alignment_record_summary(uuid, jsonb, text, uuid, uuid, jsonb, text) from public, anon, authenticated;

grant execute on function public.brief_approve(uuid, uuid, text, uuid, text, text) to service_role;
grant execute on function public.brief_save_edit(uuid, uuid, jsonb, jsonb, text, text, uuid, text, text) to service_role;
grant execute on function public.voice_alignment_record_summary(uuid, jsonb, text, uuid, uuid, jsonb, text) to service_role;
