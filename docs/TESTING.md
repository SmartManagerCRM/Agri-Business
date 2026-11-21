# Testing
`npm test` runs: **core** (19: units, costing, ledger FIFO/FEFO, license crypto) · **api** (22: activation, forged licenses, concurrent activation, lockout, device limits, refresh rotation, permissions, tenant isolation, idempotent sync, ledger immutability, reconciliation) on PGlite (real Postgres engine, in-process) · **generator** (7) · **mobile** (6: i18n parity, outbox).
Browser E2E (activation → product → sync-seeded stock → dashboard → Arabic RTL, no horizontal overflow, no console errors):
```bash
npm run dev:local -w @smartmanager/api &        # copy ACTIVATION_TOKEN
VITE_API_URL=http://localhost:8787 npm run build -w @smartmanager/mobile && npx vite preview --port 4173 &
ACTIVATION_TOKEN=… node apps/mobile/e2e/smoke.cjs
```
Not yet covered: Android device/WebView, SQLite plugin, camera/QR, load/performance, Neon+Hyperdrive integration.
