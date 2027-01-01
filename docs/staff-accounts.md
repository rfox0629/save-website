# Staff accounts: invitations, two-step sign-in and recovery

How someone gets, keeps and loses access to SAVE's assessments. Administrators
do all of this on the **Staff** page (`/admin/staff`). Nothing here applies to
ministries or donors: they sign in as before.

## Inviting a colleague

1. An administrator enters the person's name, email address and role, and
   sends the invitation. Staff need an address of their own for SAVE work: one
   that already has a ministry or donor account is refused.
2. The email's link works for 24 hours. Inviting the same address again sends
   a new one, and changes neither the name nor the role.
3. The person chooses a password, sets up an authenticator app and accepts the
   confidentiality rules (`lib/confidentiality.ts`). Until all three are done
   the account opens no staff page, route or record.

Roles: a **reviewer** assesses ministries, writes Briefs, reviews other people's
and publishes approved ones. Any two staff members can decline an application
together, if one of them is an administrator. An **administrator** can also
record SAVE's formal decision, document an exception to in-person time, make
preview links and manage staff. Nobody can change their own role, close their
own account or reset their own authenticators.

Invitations go through Supabase's email service. Without an SMTP service
configured in Supabase, it delivers only to the Supabase team's own addresses,
a few an hour: set up SMTP before inviting anyone outside the team.

## Two-step sign-in

Staff with an authenticator app enter a code from it at every sign-in. Both the
server (`lib/staff-session.ts`, `lib/review.ts`) and the database
(`app_private.current_profile_role`) ask for it: a session that gave only the
password reads nothing as staff, on any page, route or direct request.

**Before launch it is optional.** Until `STAFF_TWO_STEP_SIGN_IN=required` is in
the server's environment, a staff member without an authenticator signs in with
their password. Nothing else changes: whoever has set one up gives its code at
every sign-in, the confidentiality rules are still accepted, roles hold, and
the database still gives a password-only session nothing but that person's own
profile. The Staff page says so while it is optional.

Before public launch, and before inviting any reviewer: check that TOTP is on
in Supabase, make sure each administrator can recover their account (below),
set up SMTP, set the variable to `required` and deploy. Everyone without an
authenticator is then asked to set one up at their next page.

Each person sets up **two authenticators**, for example a phone and a second
device, under **Security** (`/dashboard/security`). Supabase has no recovery
codes, so the second one is what a lost phone falls back on. SAVE keeps asking
until there are two, and the Staff page shows how many each person has.

A new password, by reset email or otherwise, never replaces the code.

## A lost authenticator

If the person still has their other authenticator, they sign in with it, remove
the lost one under Security, and add a new one.

If they have none left, it takes two administrators, and never an email alone:

1. The first confirms who is asking by calling a number SAVE already has. On
   the Staff page they choose "Reset a lost authenticator" and record how they
   confirmed it.
2. Within a day, a second administrator confirms the reset. They should be
   sure, too, that the request is real.
3. The person is signed out everywhere, and sets up a new authenticator at
   their next sign-in.

**While SAVE has only one administrator** there is nobody to confirm a reset of
their own account, or to confirm one they requested. The owner of the Supabase
project then runs this in its SQL editor, after the same phone call. It removes
the person's authenticators, signs them out everywhere and writes the reset in
the history. They must sign in and set up a new one straight away.

```sql
do $recovery$
declare
  v_email  text := 'THE-STAFF-SIGN-IN-EMAIL';
  v_reason text := 'WHY, AND HOW THE PERSON WAS CONFIRMED';
  v_id uuid; v_name text; v_removed bigint;
begin
  select p.id, coalesce(p.display_name, u.email) into strict v_id, v_name
    from public.profiles p join auth.users u on u.id = p.id
   where lower(u.email) = lower(btrim(v_email))
     and p.role in ('admin', 'reviewer') and p.deactivated_at is null;
  if v_reason like 'WHY,%' or length(btrim(v_reason)) < 10 then
    raise exception 'Write the reason first. Nothing was changed.';
  end if;
  v_removed := app_private.remove_authenticators(v_id);
  perform app_private.end_sessions(v_id);
  perform app_private.record_staff_event(
    'staff_mfa_reset', '{"name": "Supabase project owner"}'::jsonb, null, v_reason,
    jsonb_build_object('authenticators_removed', v_removed,
                       'method', 'single-administrator recovery'),
    v_id, v_name);
end $recovery$;
```

The Supabase account is then the last way in, so it needs two-step sign-in and
saved recovery codes of its own. A second administrator, and two authenticators
each, avoid all this.

## Changing a role, and leaving

Both are on the Staff page and need a reason. The person is signed out
everywhere at once. A new role applies from their next sign-in; a deactivated
account opens nothing, and keeps its name on everything the person did.
Deactivate an account on the person's last day. Never delete one: records and
approvals refer to it.

## What is recorded

Invitations, role changes, deactivations, reactivations, resets, new and
removed authenticators and accepted rules are in `staff_audit_events`, with
who, when and why. The Staff page shows them. The database refuses to change or
delete an entry, for anyone. They are kept for the life of the assessments they
concern plus seven years.

## The first administrator, or a rebuilt database

An invitation needs an administrator to send it, so create the first account
in Supabase: add the user under Authentication, then

```sql
insert into public.profiles (id, role, display_name)
values ('<auth-user-uuid>', 'admin', 'Their Name');
```

They set up their authenticator and accept the rules at their first sign-in.
Everyone after that is invited from the Staff page.
