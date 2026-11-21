#!/usr/bin/env bash
# Restore a backup into an EMPTY database. Usage: scripts/restore.sh backups/smartmanager-XXXX.dump [target_url]
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] && set -a && . ./.env && set +a
FILE="${1:?backup file required}"; URL="${2:-${MIGRATION_DATABASE_URL:-${DATABASE_URL:-}}}"
[ -z "$URL" ] && { echo "target database url required" >&2; exit 1; }
echo "Restoring $FILE into $URL (existing objects with the same names will cause errors: use an empty database)"
read -r -p "Type YES to continue: " ok; [ "$ok" = "YES" ] || exit 1
pg_restore --no-owner --no-privileges --exit-on-error --dbname "$URL" "$FILE"
echo "restore complete — now run: npm run db:migrate   (re-applies grants for the app role)"
