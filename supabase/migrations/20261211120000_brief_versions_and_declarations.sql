-- Brief versions, approval history and conflict-of-interest declarations.
--
-- What: adds
--   * donor_briefs.voice_alignment_statement: the donor-facing Voice Alignment
--     text, written (or accepted from an AI draft) by the human author;
--   * donor_briefs.approved_version_id: the exact version a second reviewer
--     approved, which is what donors read;
--   * brief_versions: every donor-facing version of a Brief, as a read-only
--     snapshot of exactly what donors would see, with its content hash;
--   * brief_approval_events: each approval, send-back and withdrawal;
--   * assessment_declarations: each conflict-of-interest declaration made by
--     the assessment lead, Brief author or second reviewer before they act.
--
-- Why: founder decisions F-4 (one Brief, approved exactly as donors see it),
-- F-7 (re-approval and permanent version history) and the conflict-of-interest
-- declaration. History must survive later edits, so all three tables are
-- append-only: a trigger refuses UPDATE and DELETE for every role, the
-- service role included.
--
-- Access: staff (admin, reviewer) may read. Nobody writes through the API:
-- the server writes with the service role after its own role checks. Ministry,
-- donor and anonymous sessions cannot read any of it.
--
-- Non-destructive: only adds columns and tables; no existing row changes.
-- Idempotent: safe to run twice.
--
-- Deploy order: apply this migration BEFORE deploying the app code that reads
-- these tables (that code fails closed without them: no Brief reaches donors
-- without an approved version).

-- 1. New columns on donor_briefs --------------------------------------------

alter table public.donor_briefs
  add column if not exists voice_alignment_statement text;

-- 2. brief_versions ---------------------------------------------------------

create table if not exists public.brief_versions (
  id uuid primary key default gen_random_uuid(),
  brief_id uuid not null references public.donor_briefs (id) on delete restrict,
  application_id uuid not null references public.applications (id) on delete restrict,
  version integer not null check (version > 0),
  content jsonb not null,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  created_by uuid,
  created_actor_name text,
  created_actor_email text,
  reason text,
  unique (brief_id, version)
);

create index if not exists brief_versions_application_idx
  on public.brief_versions (application_id);

alter table public.donor_briefs
  add column if not exists approved_version_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'donor_briefs_approved_version_id_fkey'
  ) then
    alter table public.donor_briefs
      add constraint donor_briefs_approved_version_id_fkey
      foreign key (approved_version_id)
      references public.brief_versions (id) on delete restrict;
  end if;
end $$;

-- 3. brief_approval_events --------------------------------------------------

create table if not exists public.brief_approval_events (
  id uuid primary key default gen_random_uuid(),
  brief_id uuid not null references public.donor_briefs (id) on delete restrict,
  application_id uuid not null references public.applications (id) on delete restrict,
  -- Null only for a withdrawal of an approval given before versions existed.
  version_id uuid references public.brief_versions (id) on delete restrict,
  event text not null
    check (event in ('approved', 'withdrawn', 'changes_requested')),
  -- Null actor = the system (an automatic withdrawal).
  actor_id uuid,
  actor_name text,
  actor_email text,
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists brief_approval_events_brief_idx
  on public.brief_approval_events (brief_id, created_at);

-- 4. assessment_declarations ------------------------------------------------

create table if not exists public.assessment_declarations (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  role text not null
    check (role in ('assessment_lead', 'brief_author', 'second_reviewer')),
  stage text not null
    check (stage in (
      'inquiry_approval',
      'formal_decision',
      'publication',
      'brief_authoring',
      'brief_approval',
      'brief_send_back'
    )),
  declarant_id uuid not null,
  declarant_name text,
  declarant_email text,
  relationships text not null check (length(btrim(relationships)) > 0),
  has_disqualifying_conflict boolean not null,
  brief_version_id uuid references public.brief_versions (id) on delete restrict,
  application_status text,
  declared_at timestamptz not null default now()
);

create index if not exists assessment_declarations_lookup_idx
  on public.assessment_declarations (application_id, declarant_id);

-- 5. Append-only: refuse UPDATE and DELETE for every role -------------------

create or replace function app_private.refuse_history_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is a permanent record and cannot be changed or deleted',
    tg_table_name
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists brief_versions_append_only on public.brief_versions;
create trigger brief_versions_append_only
  before update or delete on public.brief_versions
  for each row execute function app_private.refuse_history_change();

drop trigger if exists brief_approval_events_append_only on public.brief_approval_events;
create trigger brief_approval_events_append_only
  before update or delete on public.brief_approval_events
  for each row execute function app_private.refuse_history_change();

drop trigger if exists assessment_declarations_append_only on public.assessment_declarations;
create trigger assessment_declarations_append_only
  before update or delete on public.assessment_declarations
  for each row execute function app_private.refuse_history_change();

-- TRUNCATE bypasses row triggers, so it is refused separately.
drop trigger if exists brief_versions_no_truncate on public.brief_versions;
create trigger brief_versions_no_truncate
  before truncate on public.brief_versions
  for each statement execute function app_private.refuse_history_change();

drop trigger if exists brief_approval_events_no_truncate on public.brief_approval_events;
create trigger brief_approval_events_no_truncate
  before truncate on public.brief_approval_events
  for each statement execute function app_private.refuse_history_change();

drop trigger if exists assessment_declarations_no_truncate on public.assessment_declarations;
create trigger assessment_declarations_no_truncate
  before truncate on public.assessment_declarations
  for each statement execute function app_private.refuse_history_change();

-- 6. Row-level security: staff read, nobody writes through the API ----------

alter table public.brief_versions enable row level security;
alter table public.brief_approval_events enable row level security;
alter table public.assessment_declarations enable row level security;

revoke all on public.brief_versions from anon, authenticated;
revoke all on public.brief_approval_events from anon, authenticated;
revoke all on public.assessment_declarations from anon, authenticated;

grant select on public.brief_versions to authenticated;
grant select on public.brief_approval_events to authenticated;
grant select on public.assessment_declarations to authenticated;

drop policy if exists "Staff can read brief versions" on public.brief_versions;
create policy "Staff can read brief versions"
on public.brief_versions
for select
to authenticated
using (app_private.current_profile_role() in ('admin', 'reviewer'));

drop policy if exists "Staff can read brief approval events" on public.brief_approval_events;
create policy "Staff can read brief approval events"
on public.brief_approval_events
for select
to authenticated
using (app_private.current_profile_role() in ('admin', 'reviewer'));

drop policy if exists "Staff can read assessment declarations" on public.assessment_declarations;
create policy "Staff can read assessment declarations"
on public.assessment_declarations
for select
to authenticated
using (app_private.current_profile_role() in ('admin', 'reviewer'));
