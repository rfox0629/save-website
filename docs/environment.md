# SAVE environment contract

The application reads exactly three Supabase environment variables. Nothing else
is consumed by application code — do not add integration-synced variants
(`SUPABASE_URL`, `POSTGRES_*`, etc.); they will be ignored and cause confusion.

| Variable                        | Used by                                                                        | Notes                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`      | Browser + server clients                                                       | Inlined into the client bundle at build time — a production deploy is required after changing it |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + server clients                                                       | Public by design; RLS is the security boundary                                                   |
| `SUPABASE_SERVICE_ROLE_KEY`     | Admin client (`lib/supabase/admin.ts`), scoring engine, public brief rendering | Secret — server only, never exposed to the client                                                |

Two Supabase settings must stay at their defaults, both under Authentication:

- **Two-step sign-in by authenticator app (TOTP)**, under Multi-Factor: on.
  Staff cannot set up or use an authenticator without it.
- **Confirm email**, under Sign In / Providers, Email: on. An account belongs to
  whoever can read its address's mail.

The AI features (reviewer summaries, voice-alignment synthesis, reputation
checks, document analysis) additionally require:

| Variable         | Used by                                   | Notes                          |
| ---------------- | ----------------------------------------- | ------------------------------ |
| `OPENAI_API_KEY` | `lib/ai/openai.ts` and every AI call site | Secret — server only           |
| `OPENAI_MODEL`   | `lib/ai/openai.ts`                        | Optional; defaults to `gpt-4o` |

`ANTHROPIC_API_KEY` is no longer read by any code path — the AI features moved
to OpenAI in USA-133 Phase A.

## Staff two-step sign-in

| Variable                 | Used by                | Notes                                                                                                                                                            |
| ------------------------ | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `STAFF_TWO_STEP_SIGN_IN` | `lib/staff-session.ts` | Server only. `required` makes an authenticator mandatory for all staff. Unset, setting one up is a choice. Any other value than `optional` counts as `required`. |

A change takes effect with the next deployment. It has to be `required` before
public launch and before any reviewer is invited: `docs/staff-accounts.md`.

## Public preview

| Variable                 | Used by                 | Notes                                                                                   |
| ------------------------ | ----------------------- | --------------------------------------------------------------------------------------- |
| `PUBLIC_PREVIEW_ENABLED` | `lib/public-preview.ts` | Optional. Set to `false` to turn off `/preview` and its perspectives (they answer 404). |

The preview can also be turned off without a deploy, from the database:
`update public.public_preview set enabled = false;` (set it back to `true` to
reopen). Either switch is enough. The preview reads only that one row, with the
public key, and never a real record.

## Backends

| Environment                                 | Supabase project                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| Production / Preview / Development (Vercel) | `puewobcjsgfiwcooxsmg` (save-platform, provisioned 2026-09-10)               |
| Local development                           | Local Supabase (`supabase start`, `http://127.0.0.1:54321`) via `.env.local` |

History: the original production project (`lcxgfnjfnhohlqivldkp`) was deleted
around late July 2026; every environment variable that referenced it has been
removed. The full schema lives in `supabase/migrations/`, applied in filename
order. An early migration seeds a "New City Fellowship" demonstration ministry;
`20261208220000_remove_new_city_fellowship_demo` removes it again, so it no
longer exists in production or in a freshly built database. The Phase B
"SAVE Pilot Test Ministry" and its pilot accounts were created in production by
hand; `20261209210000_remove_save_pilot_test_ministry` removed them. See
`docs/data-removals.md`.

## Provisioning a staff account

An administrator invites staff from the Staff page. `docs/staff-accounts.md`
has the whole procedure, two-step sign-in and recovery included, and the one
SQL statement that creates the first administrator of a new database.

A staff profile needs a display name (`profiles_active_staff_need_display_name`)
because attribution copies it: without one, a record names only an email
address, for good. Accounts older than that constraint are asked for a name
when they next sign in. Their earlier attribution stays as it is: an absent
name is honest, a backfilled one is not.
