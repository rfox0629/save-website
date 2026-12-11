# Backup and recovery: SAVE production

SAVE production (`save-platform`, ref `puewobcjsgfiwcooxsmg`) is on the Supabase
Free plan, which keeps **no automatic backups and no point-in-time recovery**.
The only backups that exist are the ones described here. This page says what a
backup is, where it lives, who owns it, how often it is taken, how long it is
kept, and how to prove it restores.

Nothing on this page is a secret. Backups, keys, passwords and connection
strings never go in this repository (it is public), in GitHub Actions logs, in
Linear, or in a Claude session's temporary storage beyond the time needed to
hand them over.

## Owner and custodians

| Role | Who | Holds |
| --- | --- | --- |
| Accountable owner | The founder | The backup storage account and the primary decryption key |
| Second custodian | A board officer the founder names (for example the Treasurer) | A sealed copy of the decryption key, used only if the founder cannot act |
| Operator | Whoever the founder authorises (staff, or Claude with explicit approval) | May take a pre-change backup; hands it to the owner; keeps no copy |

Restoring into production, or deleting a backup, needs the founder's approval.

## What a backup is

1. **Full dump (the recurring backup).** `supabase db dump` three times: roles,
   schema, data. It recreates the database exactly, including auth users.
   Storage objects (the private `ministry-documents` bucket) are copied
   separately once the bucket holds files; today it holds none.
2. **JSON table export (pre-change backup).** One query that returns every row
   of the SAVE tables, `auth.users`, `auth.identities`, `storage.buckets` and
   the migration history as JSON. Taken through the Supabase MCP before a
   migration or data change, when no database password is available. It holds
   data only: restore it on top of the repository's migrations
   (`scripts/backup/json-backup-to-sql.py`).

Both hold account records and confidential ministry data. They are encrypted
before they are stored anywhere.

## Encryption and where backups live

- **Encryption.** Recommended: [age](https://age-encryption.org) with a key
  pair the founder generates on their own computer. Backups are encrypted to
  the public key, which is not secret. The private key never leaves the
  founder's control, so the place that stores backups can never decrypt them.
  Interim backups taken in a Claude session use `gpg --symmetric` (AES-256)
  with a random passphrase, handed over separately from the file.
- **Backup location (persistent, under the founder's control).** A private
  GitHub repository owned by the founder (for example `save-backups`), holding
  the scheduled workflow and its encrypted artifacts. Plus a monthly copy in a
  second place the founder controls (an encrypted folder in their own cloud
  storage, or an encrypted USB drive).
- **Key location (separate from every backup).** The founder's password
  manager, plus the sealed copy held by the second custodian. Never in the
  backup repository, never next to a backup file, never in email.

## Schedule (works on Supabase Free)

| When | What | Kept |
| --- | --- | --- |
| Weekly (Sunday, scheduled workflow) | Full dump, encrypted | 12 weeks |
| First backup of each month | Copied by the owner to the second location | 12 months |
| Before every migration, data removal or bulk change | JSON export or full dump, encrypted | Until the change is deployed and verified, then 30 days |
| Quarterly | Restore test on a local stack (below) | The test log |

GitHub Actions minutes for a private repository cover a weekly job of a few
minutes many times over. The Free plan's database connection limits are not
reached by one dump a week.

## Setting up the weekly backup (the founder does this once)

1. On your own computer, install age and create a key pair:
   `age-keygen -o save-backup-key.txt`. It prints `Public key: age1…`.
   Put the whole file in your password manager, then delete the file. Give the
   second custodian a sealed copy.
2. Create a **private** repository (for example `save-backups`).
3. In that repository's Settings, Secrets and variables, Actions, add:
   - `SUPABASE_DB_URL`: the **Session pooler** connection string from the
     Supabase dashboard (Connect, Session pooler), with the database password.
     The pooler is needed because GitHub's runners have no IPv6. Special
     characters in the password must be percent-encoded.
   - `AGE_RECIPIENT`: the `age1…` public key.
4. Add the workflow below as `.github/workflows/backup.yml` in that private
   repository (never in this public one), and run it once by hand.
5. Download the first artifact, decrypt it on your computer
   (`age -d -i <key file> backup.tar.age > backup.tar`), and do the restore
   test below, or ask for it to be done for you on a local stack.

```yaml
name: Weekly encrypted backup
on:
  schedule:
    - cron: "17 6 * * 0"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  backup:
    runs-on: ubuntu-24.04
    timeout-minutes: 20
    steps:
      - uses: supabase/setup-cli@v1
        with:
          version: latest
      - name: Dump and encrypt
        env:
          SUPABASE_DB_URL: ${{ secrets.SUPABASE_DB_URL }}
          AGE_RECIPIENT: ${{ secrets.AGE_RECIPIENT }}
        run: |
          set -euo pipefail
          sudo apt-get update -qq && sudo apt-get install -y -qq age
          umask 077
          mkdir -p out
          supabase db dump --db-url "$SUPABASE_DB_URL" --role-only -f out/roles.sql
          supabase db dump --db-url "$SUPABASE_DB_URL" -f out/schema.sql
          supabase db dump --db-url "$SUPABASE_DB_URL" --use-copy --data-only -f out/data.sql
          tar -C out -cf - . | age -r "$AGE_RECIPIENT" > "save-$(date -u +%Y-%m-%d).tar.age"
          rm -rf out
          sha256sum save-*.tar.age
      - uses: actions/upload-artifact@v4
        with:
          name: save-backup
          path: save-*.tar.age
          retention-days: 90
```

The workflow prints nothing but the encrypted file's checksum. The artifact can
only be decrypted with the private key, which GitHub never sees.

## Proving a backup restores (local only)

Never restore into production to test. On a local stack:

1. `supabase start` in this repository (it applies every migration). Then
   change the local stack's login passwords, because a local stack listens on
   every network interface with well-known passwords (see `CLAUDE.md`).
2. **Full dump:** load `roles.sql`, `schema.sql` and `data.sql` with `psql`
   into an empty local Postgres, in that order.
   **JSON export:** list the local stack's insertable columns:

   ```sql
   select table_schema || '.' || table_name || '|' || column_name
   from information_schema.columns
   where table_schema in ('public', 'auth', 'storage')
     and is_generated = 'NEVER'
     and (table_schema, table_name) in (
       select table_schema, table_name from information_schema.tables
       where table_type = 'BASE TABLE')
   order by table_schema, table_name, ordinal_position;
   ```

   Save the output as `columns.txt`, then decrypt straight into the loader and
   load the result:
   `gpg --decrypt --passphrase-file KEY BACKUP.json.gpg | python3 -I scripts/backup/json-backup-to-sql.py columns.txt > load.sql`
   and `psql … -v ON_ERROR_STOP=1 -f load.sql`.
3. Fingerprint every table (row count and an md5 of its rows in a fixed order)
   on the local copy and compare with the fingerprint taken in production at
   backup time. Every table must match.
4. `shred -u load.sql`, then `supabase stop --no-backup` to delete the local
   copy and its volumes.

## Recovering production (only with the founder's approval)

1. Decide what is being recovered and to which point (the newest backup that
   predates the problem). Take a backup of production as it is now, even if
   damaged, before changing anything.
2. Prove the chosen backup restores locally (above) first.
3. Restore. For a full dump, into a new or emptied project with `psql`
   (roles, schema, data). For a JSON export, only the affected tables, on top
   of the repository's migrations.
4. Verify by fingerprint, then check the public site, sign-in, the portals and
   the preview links. If the restore went to a new project, update the Vercel
   environment variables (`docs/environment.md`) and redeploy.
5. Record what happened in `docs/data-removals.md` or a new incident note, and
   in Linear.

## Deleting a backup

A backup is deleted only when it has passed its retention period and a newer
backup that has passed a restore test exists. Delete the encrypted file and,
for a backup with its own key, the key entry. Never delete the only
recoverable backup.
