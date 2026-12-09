# Production data removals

A minimal audit record of records removed from production. It holds no
ministry data. The backups taken for each removal were temporary. They were
deleted at the founder's direction once each removal was verified.

Every removal followed the migration process in `CLAUDE.md`:

1. Fingerprint every table.
2. Take an exact backup.
3. Dry-run the removal and the rollback on a local copy of production.
4. Apply with the Supabase MCP.
5. Compare the fingerprints after.

## 2026-12-09: New City Fellowship demonstration ministry

- **Why:** the founder confirmed it was demonstration data.
- **Migration:** `20261208220000_remove_new_city_fellowship_demo`.
- **Removed:** 24 rows in 9 tables: the organization, its application,
  scoring, external checks, responses, Voice Alignment summary, and a draft
  Brief that was never approved or published. It had no accounts, documents
  or preview links.
- **Verified:** production matched the dry run's expected state in all 22
  public tables. Auth users and storage were unchanged.

## 2026-12-09: SAVE Pilot Test Ministry (Phase B pilot)

- **Why:** the founder retired the pilot so that USA Missionaries is the first
  real ministry in the production queue.
- **Migration:** `20261209210000_remove_save_pilot_test_ministry`.
- **Removed:** 91 rows in 19 tables, covering the organization, its
  application and the whole assessment trail. The 3 pilot-only accounts (pilot
  ministry, pilot admin, pilot reviewer) were also removed. The founder deleted
  its 6 test documents from storage through the Supabase dashboard.
- **Verified:**
  - Production matched the dry run's expected state in all 22 public tables.
  - Remaining: one organization (USA Missionaries) and three accounts
    (one admin, one ministry, one donor).
  - No orphaned identities, sessions, profiles, applications, responses or
    preview links remain, and no stored files.
  - The preview tables were unchanged.

Going forward, fictional test ministries live only in isolated test
environments (local Supabase, CI), never in the production assessment queue.
