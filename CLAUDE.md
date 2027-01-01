# SAVE Standard

SAVE Standard (savestandard.org) assesses ministries for donors. A ministry
applies, SAVE staff gather evidence and score it, a SAVE Brief is written by
one person and independently approved by another, and donors read the
published result. Credibility is the product: every rule below protects it.

This repository is SAVE only. USA Missionaries' own site is a different repo
and Supabase project; never change it from here.

## Architecture

- **App:** Next.js 14 App Router, TypeScript, Tailwind. Hosted on the Vercel
  project `save-platform`; every merge to `main` deploys to production.
- **Database, auth, storage:** Supabase project `save-platform` (ref
  `puewobcjsgfiwcooxsmg`). Confirm the binding from the deployed bundle, not
  from project names; the organisation holds other, unrelated projects.
  Auth is email and password plus magic links; staff with an authenticator app
  also give its code. An authenticator becomes mandatory with
  `STAFF_TWO_STEP_SIGN_IN=required`, which has to be set before public launch
  (`docs/staff-accounts.md`). Documents live in the private bucket
  `ministry-documents`, under `<organization_id>/…`.
  The "Supabase Preview" check on pull requests comes from a GitHub
  integration that still names the deleted original project, so it skips.
  `save-platform` has no branching: merging never applies a migration.
- **AI:** OpenAI through `lib/ai/openai.ts` (reviewer summary, Voice Alignment
  synthesis, reputation check, document analysis). The client honours
  `OPENAI_BASE_URL`, which the tests use.
- **Evidence and scoring:** `lib/external/*` gathers external checks
  (`orchestrator.ts`); `lib/scoring` is mechanical and makes no AI or network
  calls. Scoring rules are SAVE's methodology: never change them without the
  founder.
- **Environment:** see `docs/environment.md`. `SUPABASE_SERVICE_ROLE_KEY` and
  `OPENAI_API_KEY` are server-only and never `NEXT_PUBLIC_`.

Layout:

| Path | What |
| --- | --- |
| `app/(public)` | Public site, public summary of a Brief (`brief`), full Brief for donors and staff (`donors/[slug]`) |
| `app/(auth)/portal`, `register` | Ministry portal: inquiry, Complete Application, findings |
| `app/(auth)/applications`, `admin`, `dashboard` | Staff workspace |
| `app/(auth)/donors` | Donor library |
| `app/actions`, `app/api` | Server actions and routes: every write lives here |
| `lib/supabase/server.ts` | Session client: row-level security applies |
| `lib/supabase/admin.ts` | Service-role client: bypasses RLS, server only, after an explicit role check |
| `lib/assessment-change.ts` | The one way to change an assessment: a database function that saves everything or nothing |
| `supabase/migrations` | The schema, applied in filename order |
| `e2e/` | Playwright workflow suite |

Roles (`profiles.role`): `ministry`, `admin`, `reviewer`, `donor`. Staff means
admin or reviewer. Staff are invited, changed and removed on the Staff page:
see `docs/staff-accounts.md`.

## The workflow

1. Registration, 2. Inquiry, 3. Staff approve the inquiry,
4. Complete Application with documents, 5. External checks and scoring,
6. Voice Alignment (confidential internal and external responses),
7. Time with leadership, 8. Findings and roadmap shared with the ministry,
9. SAVE Brief drafted, 10. Independent second-reviewer approval,
11. Formal decision, 12. Publication to donors.

## Security boundaries

- **Row-level security is the boundary.** Anyone signed in can call the
  Supabase REST API directly with their session and the public key, so a
  policy must allow exactly what the app needs and nothing more. A check that
  exists only in a form or a page is not a check.
- **Ministries** write only their own records, and only while a step is open:
  the inquiry while it is a draft or more information was requested; the
  Complete Application while the inquiry is approved and unsubmitted. They
  change status only by submitting. Documents are insert-only, unreviewed,
  inside their own storage folder, and refused once SAVE has decided unless a
  reviewer reopened evidence collection. Policies plus guard triggers enforce
  this in the database.
- **New tables start closed.** A new table in `public` is granted to nobody but
  the server; its migration grants what each role needs, by column where a row
  mixes a ministry's own answers with SAVE's working record (`organizations`).
- **Staff** act through server code with the service role, after the server
  confirms their role and their sign-in code (`requireReviewerMutationAccess`,
  `lib/staff-session.ts`). A session that gave only a password is not a staff
  session, for the server or for a policy. Staff sessions do not write briefs
  directly.
- **Assessment changes** go through one database function each, never through
  separate writes: it locks the application, saves the change, records the
  Brief version, withdraws the approval it makes out of date and writes its
  history entry, or does nothing (`docs/methodology.md`). A new kind of change
  needs its own function and an entry in both SQL tests.
- **History is append-only.** `staff_audit_events`,
  `assessment_record_history`, `brief_versions`, `brief_approval_events`,
  `assessment_declarations` and `inquiry_events` refuse updates and deletes,
  from the service role too.
- **Donors** see only published, approved briefs that are not out of date, and
  only through `lib/brief-access.ts`: a session read of a database function that
  decides who may have it. The public reads a summary; the full Brief is for
  signed-in donors and staff. Pass a client component only
  the fields it displays: Next serialises every prop into the page, so a
  spread database row ships to the browser whole.
- **Routes** authenticate first and answer refused callers with 401 or 403
  (`lib/access-error.ts`). Redirects stay on site (`lib/safe-redirect.ts`).
  User-supplied links must be http(s) (`lib/web-url.ts`).
- **Attribution snapshots** (`*_actor_id`, `*_actor_name`, `*_actor_email`) are
  history and are never rewritten.
- **The repository is public.** Never commit secrets, real ministry, donor or
  financial data, or actionable details of a vulnerability that is still open
  in production (in code, comments, tests, commit messages or PR text). Fix it
  in production first; describe it afterwards.

## Independent approval

- A SAVE Brief has an author and a second reviewer, and they must be different
  people. Everyone who has changed its wording is an author, and whoever
  overrode the score it rests on cannot approve it either. The database
  enforces this (`app_private.check_independence`).
- A material edit after approval revokes the approval and unpublishes the
  Brief, and so does a material change to the evidence or the score.
  Publication needs the approval and a recorded formal decision that the
  assessment is completed: a declined application has no Brief. Unapproved
  exports are marked as drafts on every page.
- Declining an application after its Complete Application needs no Brief, but
  two people: one proposes it with reasons, a different one approves it, and one
  of them is an administrator (`lib/decline.ts`). Only the ministry is told. It
  is not a Not Recommended result, which is a completed assessment.
- **Conflict of interest:** no one affiliated with a ministry (founder, staff,
  board, family, financial tie) may author, review, approve or decide its
  assessment. Each of them declares first, and whoever declares a disqualifying
  conflict can no longer read or change that ministry's assessment. A page or
  route that shows staff an assessment asks first (`requireAssessmentPageAccess`,
  `assertNoDeclaredConflict`), and a new staff read policy asks
  `app_private.i_declared_conflict`. It cannot know of one nobody declares, so
  that stays a process rule.
  SAVE's founder is affiliated with USA Missionaries: its assessment needs an
  author and a second reviewer who both have no USAM tie.
- Claude never approves or decides an assessment, never acts as a reviewer,
  never invents evidence, references or interviews, and never publishes a
  Brief without the founder's explicit authorisation.

## Migrations

- One file per change in `supabase/migrations/`, named
  `YYYYMMDDHHMMSS_description.sql`, with a header saying what it does, why, and
  its deploy order. Non-destructive by default; idempotent where possible
  (`drop … if exists`, `create or replace`).
- Production records migrations by name under the time they were applied
  (the Supabase MCP `apply_migration`), so `supabase db push` misreads its
  history. Do not use `db push` or `db reset --linked` against production.
  Match production to the repo by name, never by version, and apply with the
  full filename (without `.sql`) as the name: see `docs/migration-history.md`
  and `scripts/check-migration-history.mjs`.
- Before applying anything to production, with the founder's approval:
  1. Confirm the project ref and compare its migration history with the repo.
  2. Back up: the Free plan has no automated backups, so take
     `supabase db dump` (roles, schema, data) and copy the storage bucket.
     Prove the backup restores.
  3. Dry-run on a local copy: `supabase db reset --local --version <latest in
     production>`, load the production data, apply the new migrations, and
     confirm every table's rows are unchanged.
  4. Prepare and test a rollback script.
  5. Deploy any app code the migration depends on first.
  6. Apply, then verify with a script that rolls itself back.
- Fingerprint every table (row count and an md5 of its rows in a fixed order)
  before and after each step, and compare: that is the proof that records are
  unchanged.
- A local stack's auth and storage services are older than production's. To
  restore a production dump into one, leave out the columns and tables it
  lacks, load `profiles` with its NOT VALID constraint lifted, and load the
  rest with `session_replication_role = replica`, or the append-only and
  upload triggers refuse the rows. An approved removal of a ministry needs the
  same setting, in its migration.
- Through the Supabase MCP `execute_sql`, write a production check as one
  `do` block that ends by raising its result: the raise rolls back everything
  the block touched, and the result comes back as the error message.
- A local stack listens on every network interface with well-known passwords.
  Before loading production data into one, change its login passwords; when
  done, delete it with `supabase stop --no-backup`. Keep backups outside the
  repo.
- After applying, the same file must be on `main`, so the repo and production
  stay in step.

## Testing

- `npm run typecheck`, `npm run lint`, `npm test` (Vitest; tests sit next to
  the code as `*.test.ts`). CI's required check is "Lint, typecheck, and
  build"; CI runs on pull requests to `main`.
- End to end: `e2e/run-local.sh` (optionally `--project=desktop` or a spec
  path). It needs a local Supabase (`supabase start -x vector,logflare`,
  Docker or Colima), builds the app, and replaces OpenAI with a local stand-in
  that returns labelled fixtures. It refuses any Supabase URL that is not
  local. Specs run in filename order and share state; the mobile project runs
  after desktop.
- Database functions, locks and append-only rules: `supabase/tests`. Run each
  `.sql` file with `psql -v ON_ERROR_STOP=1` and each `.sh` file with `bash`,
  against a local stack only. The `.sh` files race two real connections.
- A workflow or permission change needs an end-to-end test, and a permission
  fix needs a test that fails without it. Check what the browser receives
  (the full server response), not only what is visible.
- Fictional test ministries and test accounts live only in isolated test
  environments (local Supabase, CI), never in the production assessment queue.
- Test data is fictional and labelled ("E2E fixture"). Never real ministry,
  donor or financial data, and never write to production from a test.
- Report results as they are: no claimed run without its output.

## Working here

- Feature branch, pull request to `main`, green CI. Merging deploys to
  production, so merge only with the founder's go-ahead.
- Audit and repair what exists before building anything new.
- Ask before changing methodology, scoring, tiers or publication rules.
