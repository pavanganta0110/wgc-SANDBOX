#!/usr/bin/env bash
# Loads a backup into an EMPTY database. It refuses a database that already has tables, so it cannot overwrite one.
#
#   TARGET_URL='postgresql://…' scripts/restore-database.sh <file.dump> --confirm-host <db-host>
set -euo pipefail

file="${1:-}"; [ -f "$file" ] || { echo "Give the backup file first." >&2; exit 2; }
shift
confirm=""
[ "${1:-}" = "--confirm-host" ] && confirm="${2:-}"
: "${TARGET_URL:?Set TARGET_URL to the empty database to load into.}"
command -v pg_restore >/dev/null && command -v psql >/dev/null || { echo "PostgreSQL client tools (pg_restore, psql) are not installed." >&2; exit 2; }
. "$(dirname "$0")/lib/pg-env.sh"
pg_env "$TARGET_URL"
echo "Target host: $PGHOST:$PGPORT, database: $PGDATABASE"
[ "$confirm" = "$PGHOST:$PGPORT" ] || { echo "Re-run with --confirm-host $PGHOST:$PGPORT if this is the database you mean to load into." >&2; exit 2; }
[ ! -f "$file.sha256" ] || shasum -a 256 -c "$file.sha256" >/dev/null || { echo "The file does not match its checksum." >&2; exit 1; }
existing=$(psql -XAtc "select count(*) from information_schema.tables where table_schema = 'public'")
[ "$existing" = "0" ] || { echo "Refusing: the target already has $existing tables. Restore only into an empty database." >&2; exit 1; }
# The empty "public" schema already exists, so its CREATE line is left out of the list.
list=$(mktemp); trap 'rm -f "$list"' EXIT
pg_restore --list "$file" | grep -v ' SCHEMA - public ' > "$list"
pg_restore --no-owner --no-privileges --single-transaction --exit-on-error --use-list="$list" --dbname="$PGDATABASE" "$file"
echo "Restored. Check row counts of Church, Donor, Payment and GivingLink against the source before using it."
