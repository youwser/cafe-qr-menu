#!/usr/bin/env bash
# Encrypted copy of the shop's data (tables in public + private, no plain file on disk).
# The table structure is not included: it comes from supabase/migrations.
# The owner's sign-in account is not included either (recreate it, see README).
#
#   BACKUP_DB_URL=postgresql://... BACKUP_PASSPHRASE=... .github/scripts/backup.sh [out-dir]
set -euo pipefail
umask 077

: "${BACKUP_DB_URL:?set BACKUP_DB_URL (Supabase: Connect > Session pooler string)}"
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE must be at least 20 characters (try: openssl rand -base64 32)" >&2
  exit 1
fi

out_dir=${1:-backup}
mkdir -p "$out_dir"
file="$out_dir/shop-$(date -u +%Y%m%d-%H%M).sql.gz.gpg"
trap 'rc=$?; [ $rc -eq 0 ] || rm -f "$file"' EXIT

gpg_pass() { gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 "$@" 3<<< "$BACKUP_PASSPHRASE"; }

# hashed client IPs (rate_limits, order_clients) are deleted within a day: never keep them longer here
pg_dump --dbname="$BACKUP_DB_URL" --data-only --schema=public --schema=private \
  --exclude-table-data=private.rate_limits \
  --exclude-table-data=private.order_clients --no-owner --no-privileges \
  | gzip -9 \
  | gpg_pass --symmetric --cipher-algo AES256 --output "$file"

# prove it opens again and really holds the orders
tables=$(gpg_pass --decrypt "$file" | gunzip | grep -c '^COPY ')
# (no grep -q: stopping early would break the pipe and fail a good backup)
gpg_pass --decrypt "$file" | gunzip | grep '^COPY public\.orders ' > /dev/null || {
  echo "backup does not contain public.orders" >&2
  exit 1
}
echo "backup ok: $file ($tables tables, $(wc -c < "$file") bytes)"
