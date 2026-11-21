# Deployment (Cloudflare Workers + Neon)

1. **Neon**: create a project; copy the *direct* and *pooled* connection strings.
2. **Migrations** (direct URL): `DATABASE_URL=… npm run migrate -w @smartmanager/api`
3. **Signing key** (on the licensing PC, offline): `SMLICENSE_HOME=… npx tsx tools/license-generator/src/cli.ts init` → keep the vault file + passphrase backed up offline. Copy the printed *public* key.
4. **Hyperdrive**: `npx wrangler hyperdrive create smartmanager --connection-string="<pooled URL>"`; put its id in `apps/api/wrangler.toml`.
5. Set `LICENSE_PUBLIC_KEY` in `wrangler.toml [vars]`; secrets: `wrangler secret put JWT_SECRET` (≥32 random bytes), `wrangler secret put ADMIN_API_KEY`.
6. `npm run deploy -w @smartmanager/api`; add the custom domain in the Cloudflare dashboard.
7. Build the app with `VITE_API_URL=https://api.yourdomain` → `npm run cap:sync -w @smartmanager/mobile` → open `android/` in Android Studio → signed release APK/AAB. Embed the **public** key only.
8. Issue a license: `smlicense create --business "Name" --type annual` (with `SM_API_URL`/`SM_ADMIN_KEY` set it registers itself), give the customer the activation token.

## Backups
Neon: enable point-in-time restore (plan-dependent retention) and take scheduled logical dumps:
`pg_dump --format=custom "$DIRECT_URL" > backup-$(date +%F).dump`  ·  restore into a **new** branch/database first:
`pg_restore --no-owner -d "$NEW_URL" backup.dump`, then run `GET /v1/inventory/reconcile` for each business before switching traffic.
