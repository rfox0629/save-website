-- Public Preview: one sanitized, demonstration-only walkthrough of SAVE.
--
-- What: one new table, public_preview, holding a single row: the sanitized
--       demonstration content that /preview, /preview/ministry, /preview/staff
--       and /preview/donor render, and the switch that turns those routes on
--       or off. Nothing else changes.
-- Why:  the founder approved a sign-in-free demonstration of the whole
--       product. Its content is kept here, not in the public repository, and
--       apart from every real record: the preview reads this row only, never
--       an organization, application, document or Brief.
-- Security: row-level security on. Anyone may read the row while it is
--       enabled, and nobody can read it once it is disabled. Nobody but the
--       service role (server code and the dashboard) can insert, update or
--       delete it. The content is written for public viewing: no confidential
--       document, financial record, personnel detail or private response.
-- Off switch: update public.public_preview set enabled = false;
--       (or set PUBLIC_PREVIEW_ENABLED=false on the app). Every preview route
--       then answers 404 at once.
-- Deploy order: apply this migration, insert the content row, then deploy the
--       app code that reads it. Additive only: existing tables are unchanged.

create table if not exists public.public_preview (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default true,
  content jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by_name text
);

alter table public.public_preview enable row level security;

revoke all on public.public_preview from anon, authenticated;
grant select on public.public_preview to anon, authenticated;

drop policy if exists public_preview_read_when_enabled on public.public_preview;
create policy public_preview_read_when_enabled
  on public.public_preview
  for select
  to anon, authenticated
  using (enabled);

comment on table public.public_preview is
  'Sanitized demonstration content for the public /preview routes. One row; set enabled = false to turn the preview off.';
