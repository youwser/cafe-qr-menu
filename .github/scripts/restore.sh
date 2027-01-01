#!/usr/bin/env bash
# Put a backup back. REPLACES ALL DATA in the target database.
# The target must already have the tables (a new project after `supabase db push`).
# Everything happens in one transaction: on any error nothing changes.
#
#   TARGET_DB_URL=postgresql://... BACKUP_PASSPHRASE=... CONFIRM=replace-all-data \
#     .github/scripts/restore.sh shop-YYYYMMDD-HHMM.sql.gz.gpg
set -euo pipefail
umask 077

file=${1:?usage: restore.sh <backup file .sql.gz.gpg>}
: "${TARGET_DB_URL:?set TARGET_DB_URL}"
: "${BACKUP_PASSPHRASE:?set BACKUP_PASSPHRASE}"
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }
if [ "${CONFIRM:-}" != "replace-all-data" ]; then
  echo "This deletes the data now in the target. Run again with CONFIRM=replace-all-data" >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
gpg --batch --quiet --pinentry-mode loopback --passphrase-fd 3 --decrypt "$file" \
  3<<< "$BACKUP_PASSPHRASE" | gunzip > "$work/data.sql"

# pg_dump 17+ sets this; an older server does not know it and would refuse the whole file
sed -i '1,40{/^SET transaction_timeout = 0;$/d}' "$work/data.sql"

# how many rows the backup holds for each table
awk '/^COPY .* FROM stdin;$/ { table = $2; rows = 0; inside = 1; next }
     inside && /^\\\.$/      { print table, rows; inside = 0; next }
     inside                  { rows++ }' "$work/data.sql" > "$work/counts"
[ -s "$work/counts" ] || { echo "no tables in this backup" >&2; exit 1; }

{
  cat <<'SQL'
-- no triggers or foreign key checks while loading
set session_replication_role = replica;
do $$
declare t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname in ('public', 'private') loop
    execute format('truncate table %I.%I cascade', t.schemaname, t.tablename);
  end loop;
end $$;
SQL
  printf '\\i %s\n' "$work/data.sql"
  while read -r table rows; do
    cat <<SQL
do \$\$
declare n bigint;
begin
  select count(*) into n from $table;
  if n <> $rows then raise exception '$table: backup has $rows rows, database has %', n; end if;
end \$\$;
SQL
  done < "$work/counts"
} > "$work/restore.sql"

psql --dbname="$TARGET_DB_URL" --no-psqlrc --quiet --single-transaction \
  --set ON_ERROR_STOP=1 --file="$work/restore.sql" > /dev/null

echo "restored, row counts match the backup:"
sed 's/^/  /' "$work/counts"
