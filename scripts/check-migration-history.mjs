#!/usr/bin/env node
// Which repo migrations has production NOT applied yet?
//
// Production records each migration under the time it was applied (the
// Supabase MCP `apply_migration`), not under the timestamp in its filename,
// so comparing versions would report every migration as missing and invite a
// second run. This compares by NAME instead: a production entry matches a
// repo file when its name equals the file's name without `.sql`, or the file's
// name without its leading 14-digit timestamp (older entries), or an alias in
// docs/migration-history.md's table (kept here in LEGACY_ALIASES).
//
// Usage: save the production list (Supabase MCP `list_migrations`, or
//   select version, name from supabase_migrations.schema_migrations
// as JSON) to a file, then:
//   node scripts/check-migration-history.mjs production-migrations.json
//
// Read-only: it reads two lists and prints a report. It never connects to a
// database.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Production entries whose change lives inside a differently named repo file.
const LEGACY_ALIASES = {
  // Section 7 of the attribution-snapshot migration, applied on its own.
  allow_reviewer_notes_to_outlive_reviewer:
    "20260923150000_add_attribution_snapshots",
};

const here = dirname(fileURLToPath(import.meta.url));
const migrationsDir = join(here, "..", "supabase", "migrations");

const input = process.argv[2];
if (!input) {
  console.error(
    "usage: node scripts/check-migration-history.mjs <production.json>",
  );
  process.exit(2);
}

const parsed = JSON.parse(readFileSync(input, "utf8"));
const production = Array.isArray(parsed) ? parsed : parsed.migrations;
if (!Array.isArray(production)) {
  console.error(
    "Expected a JSON array of {version, name} or {migrations: [...]}.",
  );
  process.exit(2);
}

const files = readdirSync(migrationsDir)
  .filter((file) => file.endsWith(".sql"))
  .map((file) => file.replace(/\.sql$/, ""))
  .sort();

const withoutTimestamp = (name) => name.replace(/^\d{14}_/, "");
const applied = new Map();
const unmatched = [];

for (const entry of production) {
  const name = String(entry.name ?? "");
  const target =
    LEGACY_ALIASES[name] ??
    files.find((file) => file === name || withoutTimestamp(file) === name);

  if (target) {
    applied.set(target, entry.version);
  } else {
    unmatched.push(entry);
  }
}

const pending = files.filter((file) => !applied.has(file));

console.log(`Repo migrations: ${files.length}`);
console.log(`Production entries: ${production.length}`);
console.log(`Applied (matched by name): ${applied.size}`);
console.log("");
console.log(
  pending.length
    ? `NOT yet applied in production (${pending.length}):\n${pending.map((file) => `  ${file}`).join("\n")}`
    : "Every repo migration is applied in production.",
);

if (unmatched.length) {
  console.log("");
  console.log(
    `Production entries with no repo file (${unmatched.length}): investigate before applying anything:\n${unmatched
      .map((entry) => `  ${entry.version} ${entry.name}`)
      .join("\n")}`,
  );
  process.exitCode = 1;
}
