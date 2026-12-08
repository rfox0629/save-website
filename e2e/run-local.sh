#!/usr/bin/env bash
# Run the E2E suite on this machine against the local Supabase stack.
#
#   supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,realtime,postgres-meta
#   (keep Mailpit: 08-account-recovery reads the reset email from it)
#   e2e/run-local.sh            # build, then run every spec
#   SKIP_BUILD=1 e2e/run-local.sh e2e/02-permission-boundaries.spec.ts
#
# The keys come from `supabase status` for the local stack only; global setup
# refuses to run if the URL is not local.
set -euo pipefail
cd "$(dirname "$0")/.."

status_env=$(supabase status -o env)
value() { printf '%s\n' "$status_env" | grep "^$1=" | cut -d= -f2- | tr -d '"'; }

export NEXT_PUBLIC_SUPABASE_URL="$(value API_URL)"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="$(value ANON_KEY)"
export SUPABASE_SERVICE_ROLE_KEY="$(value SERVICE_ROLE_KEY)"
export NEXT_PUBLIC_SITE_URL="http://127.0.0.1:${E2E_PORT:-3100}"
export NEXT_TELEMETRY_DISABLED=1

if [ -z "${SKIP_BUILD:-}" ]; then
  npx next build ${NEXT_BUILD_FLAGS:-}
fi

npx playwright test "$@"
