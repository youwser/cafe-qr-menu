#!/usr/bin/env bash
# Is the shop up? Read-only checks of the site, the menu API and the payment functions.
# Needs SITE_URL, SUPABASE_URL, SUPABASE_ANON_KEY. Exits 1 (GitHub then emails) if not.
# It cannot tell whether payments really arrive (a wrong webhook salt looks healthy):
# the owner's payment-problems list and HitPay's webhook log cover that.
set -uo pipefail

missing=()
for v in SITE_URL SUPABASE_URL SUPABASE_ANON_KEY; do [ -n "${!v:-}" ] || missing+=("$v"); done
if [ ${#missing[@]} -gt 0 ]; then
  echo "::error::Not configured: ${missing[*]} (see README, 'Alerts and backups')"
  exit 1
fi

site="${SITE_URL%/}"
api="${SUPABASE_URL%/}"
tries="${CHECK_TRIES:-3}"
pause="${CHECK_PAUSE_SECONDS:-20}"
body=$(mktemp)
trap 'rm -f "$body"' EXIT
failed=0

# check <name> <expected status> <text the body must contain> <curl args...>
check() {
  local name=$1 want=$2 text=$3 got=000 n
  shift 3
  for ((n = 1; n <= tries; n++)); do
    : > "$body"
    got=$(curl -sS --max-time 20 -o "$body" -w '%{http_code}' "$@") || true
    if [ "$got" = "$want" ] && grep -qF -- "$text" "$body"; then
      echo "ok   $name"
      return
    fi
    [ "$n" -lt "$tries" ] && sleep "$pause"
  done
  echo "::error::$name is DOWN: HTTP $got, expected $want containing '$text' ($tries tries)"
  failed=1
}

auth=(-H "apikey: $SUPABASE_ANON_KEY" -H "Authorization: Bearer $SUPABASE_ANON_KEY")

check 'website' 200 '_app/immutable' "$site/"
check 'menu (database)' 200 '"id"' "${auth[@]}" "$api/rest/v1/menu_items?select=id&limit=1"
check 'shop settings' 200 '"online_paused"' "${auth[@]}" "$api/rest/v1/settings?select=online_paused"
# These send nothing real. The exact refusal proves the function is deployed and its
# secrets load (a missing secret answers 500 "misconfigured", not deployed answers 404).
check 'create-order' 405 'method_not_allowed' "$api/functions/v1/create-order"
check 'payment-webhook' 401 'invalid_signature' -X POST -d '{}' "$api/functions/v1/payment-webhook"
check 'check-payment' 400 'invalid_request' -X POST -d '{}' "$api/functions/v1/check-payment"
# refused without the owner's sign-in (401 either from the gateway or the function)
check 'reconcile-payments' 401 '' -X POST -d '{}' "$api/functions/v1/reconcile-payments"

exit $failed
