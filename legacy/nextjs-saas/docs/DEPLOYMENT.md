# Deployment

## Requirements
Node 22, PostgreSQL 14+ (two roles: **owner** for migrations, **app** non-superuser for runtime), HTTPS (required for phone camera QR scanning).

## Option A — Node host / VPS (e.g. Hostinger Node.js or VPS) — recommended
```bash
npm ci && npm run build
MIGRATION_DATABASE_URL=… DATABASE_URL=… npm run db:migrate && npm run db:seed
PORT=3000 node .next/standalone/server.js     # copy .next/static and public next to it (see Dockerfile)
```
Or `docker compose up -d --build` (see `docker-compose.yml`). Put Nginx/Caddy in front for HTTPS. Set `NEXT_PUBLIC_APP_URL=https://your.domain` so printed crate QR codes contain the correct URL.
Schedule alerts: `curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://your.domain/api/cron/alerts` (hourly) and `scripts/backup.sh` (daily).

## Option B — Cloudflare
Cloudflare's *free* tier hosts static sites/Pages well, but this app is a server-rendered Next.js app with PostgreSQL:
* Run the Next.js app on **Workers via `@opennextjs/cloudflare`** (not included/tested here). Worker bundle limits (3 MB compressed on Free, 10 MB on the $5 Paid plan) are likely to be exceeded by a Next.js app of this size — plan for the Paid Workers plan.
* Database: any hosted PostgreSQL (e.g. Neon/Supabase *as plain Postgres*, or your VPS) reached through **Hyperdrive**; the code uses standard `pg` (needs `nodejs_compat`). RLS requires a non-superuser role.
* Files: set `STORAGE_DRIVER=s3` with **R2**'s S3 endpoint (free tier available). `aws4fetch` is Workers-compatible.
* Cron: use a Cron Trigger that POSTs `/api/cron/alerts`.
The simplest zero-cost-ish path is therefore: Cloudflare (DNS/CDN/R2/Tunnel) in front of a small VPS running Option A.

## Environment
See `.env.example`. Required: `DATABASE_URL`, `AUTH_SECRET` (≥32 chars), `CRON_SECRET`. Behind plain HTTP (testing only) set `INSECURE_COOKIES=true`.

## Creating the DB roles
```sql
CREATE ROLE smart LOGIN PASSWORD '…' ;  CREATE DATABASE smartmanager OWNER smart;
CREATE ROLE smart_app LOGIN PASSWORD '…';   -- NOT superuser, NOT bypassrls
```
`npm run db:migrate` grants table privileges to the role named in `DATABASE_URL`.
