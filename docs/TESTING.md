# Testing
`npm test` (from the repo root) runs every workspace:

| Suite | Tests | Covers |
|---|---|---|
| `packages/core` | 19 | integer money/qty, landed cost, simulator, FIFO/FEFO ledger, Ed25519 licenses |
| `apps/api` | 69 | activation & licensing, lockout, devices, refresh rotation, permissions, tenant isolation, generic CRUD, **reception/landed cost, crates, transfers/adjustments, processing, packaging, sales dispatch/payments (partial, atomic, concurrent, idempotent)**, finance (profit vs cash), dashboard, recommendations, alerts, simulator, CSV, assistant, warehouse map, app-update endpoint — all on PGlite (real Postgres engine) |
| `apps/mobile` | 12 | i18n completeness (scans the source for every key + placeholders), offline outbox |
| `tools/license-generator` | 7 | key vault, issuing, transfer (legacy CLI) |

Browser end-to-end (needs Playwright; uses a local API on PGlite):
```bash
cd apps/api && PORT=8787 npx tsx dev/local.ts &                    # prints ACTIVATION_TOKEN
cd apps/mobile && VITE_API_URL=http://localhost:8787 npx vite build && npx vite preview --port 4173 &
ACTIVATION_TOKEN=… node apps/mobile/e2e/modules.cjs                 # full chain through the UI + all 20 screens in EN and AR
cd apps/api && NO_ENV_KEY=1 PORT=8787 npx tsx dev/local.ts &        # for the license tool
node tools/license-tool/test/e2e.cjs
```
**Not covered:** a physical Android device (SQLite plugin, camera scan, Android print dialog), load/performance, and live-traffic tests against Cloudflare + Neon beyond health, auth and read-query checks.
