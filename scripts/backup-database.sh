#!/usr/bin/env bash
# Takes a full copy of one WGC database (schema "public") into a local folder. Reads only.
#
#   DIRECT_URL='postgresql://…' scripts/backup-database.sh --confirm-host <db-host> [--out <folder>]
#
# The address is taken only from DIRECT_URL (never from a .env file), and the host must be typed again so the wrong
# database is not copied by accident. The copy holds donor data: keep it on an encrypted disk, never in a repository.
set -euo pipefail
umask 077

confirm=""; out="${HOME}/wgc-backups"
while [ $# -gt 0 ]; do
  case "$1" in
    --confirm-host) confirm="${2:-}"; shift 2 ;;
    --out) out="${2:-}"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done
: "${DIRECT_URL:?Set DIRECT_URL to the database to copy.}"
command -v pg_dump >/dev/null || { echo "pg_dump is not installed (PostgreSQL client tools, same major version as the server or newer)." >&2; exit 2; }
. "$(dirname "$0")/lib/pg-env.sh"
pg_env "$DIRECT_URL"
echo "Database host: $PGHOST:$PGPORT, database: $PGDATABASE"
[ "$confirm" = "$PGHOST:$PGPORT" ] || { echo "Re-run with --confirm-host $PGHOST:$PGPORT if this is the database you mean to copy." >&2; exit 2; }

mkdir -p "$out"
if git -C "$out" rev-parse --is-inside-work-tree >/dev/null 2>&1; then echo "Refusing to write a backup inside a git repository: $out" >&2; exit 2; fi
file="$out/wgc-$(echo "$PGHOST" | tr -c 'A-Za-z0-9' '-' | cut -c1-40)-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.partial"' EXIT
pg_dump --format=custom --no-owner --no-privileges --schema=public --file="$file.partial"
# A copy that cannot be listed cannot be restored.
tables=$(pg_restore --list "$file.partial" | grep -c ' TABLE DATA ' || true)
[ "$tables" -gt 0 ] || { echo "The copy contains no table data; nothing kept." >&2; exit 1; }
mv "$file.partial" "$file"
shasum -a 256 "$file" > "$file.sha256"
echo "Saved $file ($(du -h "$file" | cut -f1), $tables tables with data)"
