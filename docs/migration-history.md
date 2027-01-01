# Migration history: repository files and production

Production (`save-platform`, ref `puewobcjsgfiwcooxsmg`) records each
migration under the **time it was applied** (the Supabase MCP
`apply_migration`), not under the timestamp in its filename. The two are
different by design, and production's history is never rewritten to match.

## How to tell what production has applied

Match by **name**, never by version:

- Since December 2026 the recorded name is the repository filename without
  `.sql` (for example `20261211120000_brief_versions_and_declarations`).
- Older entries use the filename without its leading timestamp, or a short
  name; one is an alias (below).

`scripts/check-migration-history.mjs` does this comparison. Save production's
list (`list_migrations`, or `select version, name from
supabase_migrations.schema_migrations` as JSON) and run:

```
node scripts/check-migration-history.mjs production-migrations.json
```

It lists the repository migrations production has not applied, and any
production entry with no repository file. It is read-only.

## Rules

- Apply a new migration with `apply_migration`, giving the **full filename
  without `.sql`** as its name, so the checker and this table can match it.
- Do not use `supabase db push` or `supabase db reset --linked` against
  production: they compare versions and would try to re-run everything.
- Do not insert, update or delete rows in
  `supabase_migrations.schema_migrations` to make versions match. The history
  is the record of what ran and when.
- Write migrations to be idempotent (`if not exists`, `create or replace`,
  `drop … if exists`), so an accidental second run changes nothing. Both
  December 11 migrations were rehearsed twice in a row to prove this.

## Mapping (as of December 30, 2026)

| Production version | Production name | Repository file |
| --- | --- | --- |
| `20260910221949` | `001_organizations` | `001_organizations.sql` |
| `20260910222012` | `002_applications` | `002_applications.sql` |
| `20260910222020` | `003_inquiry_responses` | `003_inquiry_responses.sql` |
| `20260910222040` | `004_vetting_responses` | `004_vetting_responses.sql` |
| `20260910222057` | `005_scores` | `005_scores.sql` |
| `20260910222114` | `006_score_components` | `006_score_components.sql` |
| `20260910222142` | `007_risk_flags` | `007_risk_flags.sql` |
| `20260910222200` | `008_reviewer_notes` | `008_reviewer_notes.sql` |
| `20260910222216` | `009_documents` | `009_documents.sql` |
| `20260910222223` | `010_external_checks` | `010_external_checks.sql` |
| `20260910222249` | `011_donor_briefs` | `011_donor_briefs.sql` |
| `20260910222332` | `012_rls_policies` | `012_rls_policies.sql` |
| `20260910222338` | `013_add_inquiry_submitted_at` | `013_add_inquiry_submitted_at.sql` |
| `20260910222343` | `014_add_vetting_submitted_at` | `014_add_vetting_submitted_at.sql` |
| `20260910222353` | `015_add_donor_brief_public_fields` | `015_add_donor_brief_public_fields.sql` |
| `20260910222406` | `016_donor_requests` | `016_donor_requests.sql` |
| `20260910222430` | `20260407221440_create_ministry_documents_bucket` | `20260407221440_create_ministry_documents_bucket.sql` |
| `20260910222435` | `20260407235924_add_ai_summary_to_applications` | `20260407235924_add_ai_summary_to_applications.sql` |
| `20260910222441` | `20260408130000_add_ai_summary_generated_at_to_applications` | `20260408130000_add_ai_summary_generated_at_to_applications.sql` |
| `20260910222450` | `20260408150000_add_voice_alignment` | `20260408150000_add_voice_alignment.sql` |
| `20260910222513` | `20260408160000_add_voice_alignment_summaries` | `20260408160000_add_voice_alignment_summaries.sql` |
| `20260910222528` | `20260409090000_add_include_voice_alignment_to_donor_briefs` | `20260409090000_add_include_voice_alignment_to_donor_briefs.sql` |
| `20260910222625` | `20260409113000_seed_new_city_fellowship` | `20260409113000_seed_new_city_fellowship.sql` |
| `20260915145131` | `20260915000000_add_diligence_engagements` | `20260915000000_add_diligence_engagements.sql` |
| `20260915145949` | `20260915010000_add_voice_alignment_rls_policies` | `20260915010000_add_voice_alignment_rls_policies.sql` |
| `20260915185348` | `20260915020000_phase_b_publishing_and_roadmap` | `20260915020000_phase_b_publishing_and_roadmap.sql` |
| `20260916170829` | `add_inquiry_events` | `20260916120000_add_inquiry_events.sql` |
| `20260923152754` | `add_attribution_snapshots` | `20260923150000_add_attribution_snapshots.sql` |
| `20260923152907` | `allow_reviewer_notes_to_outlive_reviewer` | `20260923150000_add_attribution_snapshots.sql` (section 7, applied separately) |
| `20260924152005` | `ministry_findings_projection_rls` | `20260924120000_ministry_findings_projection_rls.sql` |
| `20260924173631` | `ministry_brief_read_requires_publication` | `20260924130000_ministry_brief_read_requires_publication.sql` |
| `20260924174325` | `decision_lifecycle_state` | `20260924140000_decision_lifecycle_state.sql` |
| `20261203163552` | `20261020120000_require_staff_display_name` | `20261020120000_require_staff_display_name.sql` |
| `20261203163624` | `20261203120000_ministry_write_boundaries` | `20261203120000_ministry_write_boundaries.sql` |
| `20261203193213` | `20261203150000_ministry_documents_insert_only` | `20261203150000_ministry_documents_insert_only.sql` |
| `20261203193432` | `20261203140000_voice_alignment_invite_expiry` | `20261203140000_voice_alignment_invite_expiry.sql` |
| `20261206013126` | `20261206120000_platform_preview_links` | `20261206120000_platform_preview_links.sql` |
| `20261206034735` | `20261206150000_public_preview` | `20261206150000_public_preview.sql` |
| `20261209142006` | `20261208220000_remove_new_city_fellowship_demo` | `20261208220000_remove_new_city_fellowship_demo.sql` |
| `20261209210206` | `20261209210000_remove_save_pilot_test_ministry` | `20261209210000_remove_save_pilot_test_ministry.sql` |
| `20261210171249` | `20261211120000_brief_versions_and_declarations` | `20261211120000_brief_versions_and_declarations.sql` |
| `20261210232336` | `20261211130000_atomic_brief_review_actions` | `20261211130000_atomic_brief_review_actions.sql` |
| `20261211130648` | `20261212120000_voice_alignment_atomic_and_latest_version` | `20261212120000_voice_alignment_atomic_and_latest_version.sql` |
| `20261229230610` | `20261229120000_voice_alignment_board_oversight` | `20261229120000_voice_alignment_board_oversight.sql` |
| `20261229230734` | `20261229130000_assessment_records_staff_only` | `20261229130000_assessment_records_staff_only.sql` |
| `20261230040041` | `20261230120000_assessment_history_and_evidence_lock` | `20261230120000_assessment_history_and_evidence_lock.sql` |
| `20261230184950` | `20261230130000_atomic_assessment_changes` | `20261230130000_atomic_assessment_changes.sql` |
| `20261230185207` | `20261230140000_staff_accounts_and_two_step_sign_in` | `20261230140000_staff_accounts_and_two_step_sign_in.sql` |
| `20261230185425` | `20261230150000_ministry_confidentiality_and_disclosures` | `20261230150000_ministry_confidentiality_and_disclosures.sql` |
| `20261230201049` | `20261230160000_organization_staff_fields` | `20261230160000_organization_staff_fields.sql` |
| `20261231020748` | `20261231120000_donor_access_and_validity` | `20261231120000_donor_access_and_validity.sql` |
| `20261231212140` | `20261231180000_conflict_access_and_declined_briefs` | `20261231180000_conflict_access_and_declined_briefs.sql` |

Every migration above is applied in production (checked January 1, 2027).

Waiting for the founder's approval, and not applied:
`20270101120000_declining_takes_two_people`. Apply it before deploying the app
code that comes with it, which reads `decline_proposals`.

### Notes on the table

`allow_reviewer_notes_to_outlive_reviewer` was applied on its own two minutes
after `add_attribution_snapshots`; in the repository it is section 7 of
`20260923150000_add_attribution_snapshots.sql`. Production has the change
(`reviewer_notes.reviewer_id` is nullable and carries the section's comment),
checked December 10, 2026.
