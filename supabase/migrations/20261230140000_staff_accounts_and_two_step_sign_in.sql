-- Staff accounts are invited, changed and closed on the record, and staff need
-- two-step sign-in (Linear USA-381; account security plan, phase 1).
--
-- What:
--   * profiles gains who invited a staff member and when, and when they
--     acknowledged SAVE's confidentiality rules.
--   * staff_account_change (new): an administrator invites, changes the role
--     of, deactivates or reactivates a staff account, or resets a lost
--     authenticator. Each writes its history event in the same transaction.
--     A role change, a deactivation and a reset also sign the person out
--     everywhere; a reset removes their authenticators.
--   * staff_record_own_security (new): a staff member's own acknowledgement,
--     and the authenticators they add or remove.
--   * app_private.current_profile_role() answers for a staff session only
--     once it has passed two-step sign-in (aal2). Every access rule for staff
--     goes through this function, so a staff password alone reads nothing but
--     that person's own profile. Ministries and donors are not affected.
--
-- Why: SAVE is about to have staff who are independent of its founder. Who may
-- read confidential evidence, and since when, has to be on record; and a
-- stolen password must not be enough to read it.
--
-- Rules kept here, whatever the page does:
--   * nobody changes their own role or closes their own account, and the
--     administrator acting must still be one when the change is made, so SAVE
--     can never be left without an administrator;
--   * resetting an authenticator takes two administrators: one asks, saying how
--     they confirmed who the person is, and another confirms within a day.
--
-- Access: service role only, after the server's own checks.
--
-- Non-destructive: adds columns and functions, and replaces one function.
-- No existing row is changed. Idempotent.
--
-- Deploy order: after 20261230130000_atomic_assessment_changes and before the
-- app code that uses it. The app code already deployed keeps working: it reads
-- everything but the person's own profile with the service role.

-- 1. Profiles -----------------------------------------------------------------

alter table public.profiles
  add column if not exists invited_by uuid,
  add column if not exists invited_at timestamptz,
  add column if not exists confidentiality_acknowledged_at timestamptz,
  add column if not exists confidentiality_version text;

-- 2. Staff accounts -------------------------------------------------------------

-- Signs a person out everywhere. Supabase offers no call for this that takes a
-- person rather than one of their sessions.
create or replace function app_private.end_sessions(p_user_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.sessions where user_id = p_user_id
$$;

-- Removes a person's authenticators, so they set up a new one at their next
-- sign-in. Here rather than through the auth service's API, so that a reset is
-- never on record without having happened, or the other way round.
create or replace function app_private.remove_authenticators(p_user_id uuid)
returns bigint
language sql
security definer
set search_path = ''
as $$
  with removed as (delete from auth.mfa_factors where user_id = p_user_id returning 1)
  select count(*) from removed
$$;

revoke all on function app_private.end_sessions(uuid), app_private.remove_authenticators(uuid)
  from public;
grant execute on function app_private.end_sessions(uuid), app_private.remove_authenticators(uuid)
  to service_role;

create or replace function public.staff_account_change(
  p_change text,
  p_user_id uuid,
  p_role text,
  p_display_name text,
  p_email text,
  p_reason text,
  p_actor jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid;
  v_target public.profiles%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_name text := nullif(btrim(coalesce(p_display_name, '')), '');
  v_details jsonb := '{}'::jsonb;
  v_request public.staff_audit_events%rowtype;
begin
  -- One change at a time: two administrators can never remove each other at the
  -- same moment. The actor is checked after the lock, as they are now.
  perform 1 from public.profiles
   where role in ('admin', 'reviewer')
   order by id
     for update;
  v_actor_id := app_private.require_staff(p_actor, true);

  if p_user_id = v_actor_id then
    raise exception using errcode = 'PT403',
      message = 'You cannot change your own staff account. Another administrator must do it.';
  end if;

  select * into v_target from public.profiles where id = p_user_id;

  if p_change = 'staff_invited' then
    if v_target.id is not null then
      raise exception using errcode = 'PT409',
        message = 'That person already has a SAVE account. Staff need their own email address for SAVE work.';
    end if;
    if p_role is null or p_role not in ('admin', 'reviewer') then
      raise exception using errcode = 'PT400', message = 'Choose Reviewer or Administrator.';
    end if;
    if v_name is null then
      raise exception using errcode = 'PT400', message = 'Enter the person''s name.';
    end if;

    insert into public.profiles (id, role, display_name, invited_by, invited_at)
    values (p_user_id, p_role, v_name, v_actor_id, now());
    v_details := jsonb_build_object('role', p_role);
  else
    if v_target.id is null or v_target.role not in ('admin', 'reviewer') then
      raise exception using errcode = 'PT404', message = 'That staff account could not be found.';
    end if;
    v_name := v_target.display_name;
    -- Every active staff account needs a name (a rule of the table itself).
    if p_change in ('staff_role_changed', 'staff_reactivated')
       and nullif(btrim(coalesce(v_name, '')), '') is null then
      raise exception using errcode = 'PT400',
        message = 'This account has no name on file yet, so it cannot be changed. The person adds it when they next sign in.';
    end if;

    case p_change
      when 'staff_role_changed' then
        v_reason := app_private.require_reason(v_reason, 'A role change');
        if p_role is null or p_role not in ('admin', 'reviewer') then
          raise exception using errcode = 'PT400', message = 'Choose Reviewer or Administrator.';
        end if;
        if v_target.deactivated_at is not null then
          raise exception using errcode = 'PT400', message = 'Reactivate this account before changing its role.';
        end if;
        if p_role = v_target.role then
          raise exception using errcode = 'PT409', message = 'That is already their role.';
        end if;
        update public.profiles set role = p_role where id = p_user_id;
        perform app_private.end_sessions(p_user_id);
        v_details := jsonb_build_object('from', v_target.role, 'to', p_role);

      when 'staff_deactivated' then
        v_reason := app_private.require_reason(v_reason, 'Deactivating an account');
        if v_target.deactivated_at is not null then
          raise exception using errcode = 'PT409', message = 'That account is already deactivated.';
        end if;
        update public.profiles set deactivated_at = now() where id = p_user_id;
        perform app_private.end_sessions(p_user_id);
        v_details := jsonb_build_object('role', v_target.role);

      when 'staff_reactivated' then
        v_reason := app_private.require_reason(v_reason, 'Reactivating an account');
        if v_target.deactivated_at is null then
          raise exception using errcode = 'PT409', message = 'That account is already active.';
        end if;
        update public.profiles set deactivated_at = null where id = p_user_id;
        v_details := jsonb_build_object('role', v_target.role);

      when 'staff_mfa_reset_requested' then
        v_reason := app_private.require_reason(
          v_reason, 'An authenticator reset (say how you confirmed who the person is)');

      when 'staff_mfa_reset' then
        -- The latest request in the last day that has not been used.
        select * into v_request
          from public.staff_audit_events e
         where e.action = 'staff_mfa_reset_requested'
           and e.subject_id = p_user_id
           and e.occurred_at > now() - interval '24 hours'
           and not exists (
             select 1 from public.staff_audit_events r
              where r.action = 'staff_mfa_reset'
                and r.subject_id = p_user_id
                and r.occurred_at > e.occurred_at
           )
         order by e.occurred_at desc
         limit 1;
        if v_request.id is null then
          raise exception using errcode = 'PT400',
            message = 'Another administrator must request this reset first, within the last 24 hours.';
        end if;
        if v_request.actor_id = v_actor_id then
          raise exception using errcode = 'PT403',
            message = 'A second administrator must confirm the reset you requested.';
        end if;
        v_details := jsonb_build_object(
          'request_id', v_request.id,
          'requested_by', v_request.actor_name,
          'authenticators_removed', app_private.remove_authenticators(p_user_id)
        );
        -- A lost phone may still be signed in.
        perform app_private.end_sessions(p_user_id);

      else
        raise exception 'Unknown staff account change.';
    end case;
  end if;

  perform app_private.record_staff_event(
    p_change, p_actor, null, v_reason, v_details, p_user_id, coalesce(v_name, p_email)
  );
end;
$$;

-- What a staff member records about their own account. The first acknowledgement
-- also sets their display name when none is on file: a name is required on every
-- active staff account.
create or replace function public.staff_record_own_security(
  p_action text,
  p_version text,
  p_display_name text,
  p_actor jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor_id uuid := app_private.require_staff(p_actor);
  v_name text := nullif(btrim(coalesce(p_display_name, '')), '');
begin
  if p_action = 'staff_confidentiality_acknowledged' then
    if nullif(btrim(coalesce(p_version, '')), '') is null then
      raise exception 'An acknowledgement names the version of the rules.';
    end if;

    update public.profiles set
      display_name = coalesce(nullif(btrim(coalesce(display_name, '')), ''), v_name),
      confidentiality_acknowledged_at = now(),
      confidentiality_version = p_version
    where id = v_actor_id
    returning display_name into v_name;

    perform app_private.record_staff_event(
      p_action, p_actor || jsonb_build_object('name', v_name), null, null,
      jsonb_build_object('version', p_version), v_actor_id, v_name
    );
  elsif p_action in ('staff_mfa_enrolled', 'staff_mfa_removed') then
    perform app_private.record_staff_event(
      p_action, p_actor, null, null, '{}'::jsonb, v_actor_id, p_actor ->> 'name'
    );
  else
    raise exception 'Unknown account event.';
  end if;
end;
$$;

revoke all on function public.staff_account_change(text, uuid, text, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.staff_account_change(text, uuid, text, text, text, text, jsonb)
  to service_role;
revoke all on function public.staff_record_own_security(text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.staff_record_own_security(text, text, text, jsonb)
  to service_role;

-- 3. Two-step sign-in for staff ------------------------------------------------------

create or replace function app_private.current_profile_role()
returns text
language sql
stable
security definer
set search_path = 'public'
as $$
  select p.role
  from public.profiles as p
  where p.id = auth.uid()
    and p.deactivated_at is null
    and (
      p.role in ('ministry', 'donor')
      or coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
    )
$$;
