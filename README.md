# SmartManager Agri-Business
*Smart Agriculture. Smarter Business.*

Licensed Android app (React · TypeScript · Capacitor · Tailwind · SQLite) + Cloudflare Workers API + Neon PostgreSQL,
for businesses that buy produce in bulk, store it in cold rooms/crates, process, package and sell it.
Not SaaS: customers buy a license (lifetime / annual / six-month / custom), activate it in the APK, and manage their business.

## Repository
| Path | What |
|---|---|
| `packages/core` | Pure domain logic shared by app, API and tools: exact integer money/qty, costing & profitability simulator, FIFO/FEFO ledger, Ed25519 license sign/verify, sync protocol |
| `apps/api` | Cloudflare Worker (Hono) · Postgres migrations · auth, licensing, devices, employees, idempotent sync, inventory ledger |
| `apps/mobile` | React + Capacitor Android app: design system, AR/FR/EN + RTL, Keystore session, offline outbox engine |
| `tools/license-generator` | Offline license issuer (encrypted private key, history, revoke, transfer) for Windows/any Node |
| `legacy/nextjs-saas` | Earlier Next.js/VPS prototype, kept for reference only. **Not part of the product** (it violates the Cloudflare/no-VPS/no-SaaS requirements). |
| `docs/` | `STATUS.md` (what is and isn't built), `DEPLOYMENT.md`, `TESTING.md`, `LICENSING.md` |

## Quick start
```bash
npm install
npm test                                   # core + API (real Postgres semantics via PGlite) + mobile + generator
npm run typecheck
npm run dev:local -w @smartmanager/api     # local API on PGlite; prints a ready-to-use ACTIVATION_TOKEN
npm run dev -w @smartmanager/mobile        # set VITE_API_URL=http://localhost:8787
```
**Read `docs/STATUS.md` first**: it lists exactly which of the 14 phases are done, partial, or not started.
