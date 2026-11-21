# Backup & restore
* Backup: `npm run db:backup` (custom-format `pg_dump`, 14-day retention via `KEEP_DAYS`, optional `BACKUP_S3_URI` copy). Schedule daily with cron: `0 2 * * * cd /srv/app && npm run db:backup`.
* Uploaded files live in `STORAGE_LOCAL_DIR` (back up the directory) or in your S3/R2 bucket (enable bucket versioning).
* Restore into an empty database: `scripts/restore.sh backups/smartmanager-XXXX.dump <target_url>` then `npm run db:migrate`.
* Test restores regularly; verify stock integrity afterwards (the `verifyIntegrity` check in `services/inventory.ts` compares balances with the ledger).
