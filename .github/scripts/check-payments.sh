#!/usr/bin/env bash
# Did a customer pay without the order reaching the board? HitPay's message can get lost, and
# the staff board only checks while it is open. This runs the same check hourly.
# Needs SUPABASE_URL and RECONCILE_KEY (the same value as the Edge Function secret).
# Exits 1 (GitHub then emails) when it rescued an order, or when it could not check.
set -uo pipefail

if [ -z "${RECONCILE_KEY:-}" ] || [ -z "${SUPABASE_URL:-}" ]; then
  echo "::error::Missed-payment check is not set up: RECONCILE_KEY or SUPABASE_URL is empty (see README, 'Alerts and backups')"
  exit 1
fi

url="${SUPABASE_URL%/}/functions/v1/reconcile-payments"
body=$(mktemp)
trap 'rm -f "$body"' EXIT
found=0
unanswered=0
# 10 orders a call; a food truck never has 100 unpaid ones (the shop's own limit)
for _ in 1 2 3 4 5 6 7 8 9 10; do
  # the key goes in through stdin: never in the process list or the log
  code=$(printf 'header = "x-reconcile-key: %s"\n' "$RECONCILE_KEY" \
    | curl -sS --max-time 60 -K - -o "$body" -w '%{http_code}' -X POST -d '{}' "$url") || true
  checked=$(sed -n 's/.*"checked":\([0-9]*\).*/\1/p' "$body")
  paid=$(sed -n 's/.*"paid":\([0-9]*\).*/\1/p' "$body")
  failed=$(sed -n 's/.*"failed":\([0-9]*\).*/\1/p' "$body")
  if [ "$code" != 200 ] || [ -z "$checked" ] || [ -z "$paid" ] || [ -z "$failed" ]; then
    echo "::error::Could not check for missed payments: HTTP $code"
    exit 1
  fi
  found=$((found + paid))
  unanswered=$((unanswered + failed))
  [ $((checked + failed)) -eq 0 ] && break
done

if [ "$found" -gt 0 ]; then
  echo "::error::$found paid order(s) had not reached the board. They are on it now: open the staff board, and check HitPay's webhook log."
  exit 1
fi
if [ "$unanswered" -gt 0 ]; then
  echo "::error::HitPay did not answer about $unanswered unpaid order(s). The next hourly check asks again."
  exit 1
fi
echo "ok   no missed payments"
