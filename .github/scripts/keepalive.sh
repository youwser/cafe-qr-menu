#!/usr/bin/env bash
# One small read so Supabase does not pause the free project.
# PROJECT_LIVE=true: missing settings are a failure (red run + email), not a skip.
set -euo pipefail

if [ -z "${SUPABASE_URL:-}" ] || [ -z "${SUPABASE_ANON_KEY:-}" ]; then
  if [ "${PROJECT_LIVE:-}" = "true" ]; then
    echo "::error::PROJECT_LIVE is true but SUPABASE_URL / SUPABASE_ANON_KEY are not set: nothing is keeping the database awake"
    exit 1
  fi
  echo "::notice::Not configured yet and PROJECT_LIVE is not 'true': skipping"
  exit 0
fi

curl -fsS --max-time 20 --retry 3 --retry-delay 20 \
  "${SUPABASE_URL%/}/rest/v1/settings?select=business_name" \
  -H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY" > /dev/null
echo "ok"
