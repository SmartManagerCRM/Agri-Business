#!/usr/bin/env bash
# Automated PostgreSQL backup. Usage: scripts/backup.sh [output_dir]
# Reads MIGRATION_DATABASE_URL (or DATABASE_URL) from the environment / .env.  Keeps the last $KEEP_DAYS days (default 14).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
URL="${BACKUP_DATABASE_URL:-${MIGRATION_DATABASE_URL:-${DATABASE_URL:-}}}"
[ -z "$URL" ] && { echo "DATABASE_URL not set" >&2; exit 1; }
DIR="${1:-./backups}"; mkdir -p "$DIR"
FILE="$DIR/smartmanager-$(date -u +%Y%m%d-%H%M%S).dump"
pg_dump --format=custom --no-owner --no-privileges --file "$FILE" "$URL"
echo "backup written: $FILE ($(du -h "$FILE" | cut -f1))"
find "$DIR" -name 'smartmanager-*.dump' -mtime +"${KEEP_DAYS:-14}" -delete
# optional off-site copy to any S3-compatible bucket (needs aws cli): BACKUP_S3_URI=s3://bucket/path
if [ -n "${BACKUP_S3_URI:-}" ] && command -v aws >/dev/null; then aws s3 cp "$FILE" "$BACKUP_S3_URI/" ${BACKUP_S3_ENDPOINT:+--endpoint-url "$BACKUP_S3_ENDPOINT"}; fi
