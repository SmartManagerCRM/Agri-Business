# SmartManager Agri-Business

Multi-tenant SaaS for agricultural trading & cold-storage companies:
**Purchase → Reception → Quality → Storage → Inventory → Processing → Packaging → Sales → Financial analysis.**

Stack: Next.js 15 (App Router, Server Actions) · TypeScript · Tailwind · PostgreSQL 14+ · Drizzle ORM · Recharts · QR (qrcode / html5-qrcode). No Supabase, no paid API required.

## Quick start (development)
```bash
cp .env.example .env            # edit secrets
# PostgreSQL: create an owner role + an app role (NOT superuser; RLS only protects non-superusers)
createdb smartmanager
npm install
npm run db:migrate              # applies drizzle/*.sql (schema, RLS policies, ledger triggers) and grants the app role
npm run db:seed                 # default plans + platform Super Admin (SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD). No demo data.
npm run dev                     # http://localhost:3000
npm test                        # 30+ integration tests against a real Postgres test DB (see tests/)
```
Sign up a company at `/register` (free trial), or sign in as Super Admin at `/login` → `/admin`.

## Architecture highlights
* **Immutable stock ledger** (`inventory_transactions`, DB trigger forbids UPDATE/DELETE) + transactionally maintained `inventory_balances`; the only writer is `services/inventory.post()` (row-locked, non-negative CHECK, `verifyIntegrity()` re-derives balances from the ledger).
* **Lots**: every purchase creates `LOT-YYYY-NNNNNN` with attributable-expense cost; processing/packaging split outputs per source lot so traceability and per-lot cost are preserved.
* **Crates are assets**: `crates` + `crate_movements`; product in a crate is ledger stock keyed by crate; capacity enforced in the ledger path.
* **FIFO / FEFO** allocation configurable per tenant (processing, packaging, dispatch).
* **Tenant isolation**: `tenant_id` on every table + PostgreSQL Row-Level Security (`app.tenant_id` set per transaction in `withTenant`). Super Admin uses an explicit bypass.
* **Money**: transaction currency + rate stored; base-currency amounts for reporting; never invents exchange rates or market prices.
* **Forecast vs fact**: confirmed figures come from ledger/deliveries; anything derived from manually entered market prices is flagged **EST.**
* **AI assistant**: read-only tools; rule-based by default, Claude via `ANTHROPIC_API_KEY` for Enterprise.

## Docs
`docs/DEPLOYMENT.md` · `docs/SECURITY_AND_TESTING.md` · `docs/BACKUP_RESTORE.md` · `docs/INTEGRATIONS.md`
