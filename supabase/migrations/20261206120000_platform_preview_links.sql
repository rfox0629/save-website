-- Platform Preview: temporary, revocable, read-only preview links.
--
-- What: two new tables, nothing else.
--   preview_links           one row per link an administrator generated. Only
--                           the SHA-256 hash of the token is stored; the token
--                           itself is shown once, to the administrator.
--   preview_demonstrations  optional demonstration-only content for one
--                           ministry, shown inside its previews and labelled as
--                           such. It never touches the real assessment tables.
-- Why:  the founder needs to review the ministry, staff and donor experiences
--       on any device without separate accounts, without weakening the
--       authentication of the real routes.
-- Security: row-level security on, no policies, and no grants to anon or
--       authenticated. Only server code using the service role, after it has
--       checked the caller (an administrator for generation and revocation, a
--       valid unexpired unrevoked token for viewing), can read either table.
-- Deploy order: apply this migration, then deploy the app code that uses it.
--       Additive only: existing tables and rows are unchanged.

create table if not exists public.preview_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  scope text not null check (scope in ('ministry', 'staff', 'donor')),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  label text,
  created_by uuid references public.profiles (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  last_opened_at timestamptz,
  constraint preview_links_expiry_window check (
    expires_at > created_at and expires_at <= created_at + interval '30 days'
  )
);

create index if not exists preview_links_organization_idx
  on public.preview_links (organization_id, created_at desc);

create table if not exists public.preview_demonstrations (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  content jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by_name text
);

alter table public.preview_links enable row level security;
alter table public.preview_demonstrations enable row level security;

revoke all on table public.preview_links from anon, authenticated;
revoke all on table public.preview_demonstrations from anon, authenticated;
