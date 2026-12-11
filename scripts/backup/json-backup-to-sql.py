#!/usr/bin/env python3
"""Turn a decrypted SAVE JSON backup into SQL that loads it into a LOCAL stack.

Used to prove a backup restores (docs/backup-and-recovery.md). Never point the
output at production. The backup holds account records: keep it decrypted only
in a private directory, pipe it straight in, and shred any copy afterwards.

  gpg --decrypt --passphrase-file KEY BACKUP.json.gpg \
    | python3 -I scripts/backup/json-backup-to-sql.py columns.txt > load.sql

columns.txt lists the local stack's insertable columns, one "schema.table|column"
per line (the query is in docs/backup-and-recovery.md). Columns the local stack
lacks (its auth service is older than production's) are reported and skipped.
The script contains no data.
"""
import json, sys
cols = {}
for line in open(sys.argv[1]):
    line = line.strip()
    if not line: continue
    t, c = line.split('|')
    cols.setdefault(t, []).append(c)
bk = json.load(sys.stdin)
skip = {'supabase_migrations.schema_migrations'}
order = ['auth.users', 'auth.identities', 'storage.buckets', 'public.organizations', 'public.profiles']
tables = order + sorted(t for t in bk['tables'] if t not in order)
out = ["begin;", "set session_replication_role = replica;",
       "alter table public.profiles drop constraint if exists profiles_active_staff_need_display_name;"]
for t in tables:
    rows = bk['tables'][t]
    if t in skip or not rows: continue
    local = cols[t]
    keys = set().union(*(r.keys() for r in rows))
    use = [c for c in local if c in keys]
    missing = sorted(keys - set(local))
    if missing: out.append(f"-- {t}: backup columns not in local schema: {', '.join(missing)}")
    cl = ', '.join(f'"{c}"' for c in use)
    tag = '$bk_' + t.replace('.', '_') + '$'
    out.append(f"delete from {t};")
    out.append(f"insert into {t} ({cl}) select {cl} from jsonb_populate_recordset(null::{t}, {tag}{json.dumps(rows)}{tag}::jsonb);")
out.append("set session_replication_role = origin;")
out.append("alter table public.profiles add constraint profiles_active_staff_need_display_name check (role not in ('admin', 'reviewer') or deactivated_at is not null or (display_name is not null and btrim(display_name) <> '')) not valid;")
out.append("commit;")
print('\n'.join(out))
