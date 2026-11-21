# Build status (honest)

Legend: ✅ built **and tested** · 🟡 built, not yet verified on target · ⬜ not started

| Phase | Scope | State |
|---|---|---|
| 1 Branding & foundation | Palette tokens, logo mark, design system, monorepo, Worker, Postgres schema, Hyperdrive/Neon wiring | ✅ tokens/logo/UI kit/schema/Worker · 🟡 Hyperdrive+Neon not deployed (needs your Cloudflare/Neon accounts) |
| 2 Auth & licensing | Ed25519 licenses, activation, login, lockout, refresh rotation + reuse detection, devices (limit/revoke), employees, roles/custom permissions, live suspension/revocation | ✅ (22 API tests) |
| 3 Core management | Dashboard (real KPIs), products | ✅ dashboard (stock/lots/value/integrity) & products · ⬜ suppliers, customers, business settings, remaining KPIs |
| 4 Procurement | Purchases → lots (`LOT-YYYY-NNNNNN`, server-assigned) | ✅ API op `purchase.create` · ⬜ UI, partial payments, reception/quality inspection records |
| 5 Storage | Crates, QR, warehouses, cold rooms, map | ⬜ (location is a plain id for now) |
| 6 Inventory | Append-only ledger, FIFO/FEFO, partial withdrawal, no negative stock, reconciliation | ✅ receive/withdraw/loss/damage + reconcile (DB trigger + CHECK) · ⬜ transfers, adjustments, UI for operations |
| 7 Processing & packaging | | 🟡 cost-split math in core (`planProcessing`) · ⬜ API/UI |
| 8 Sales & market | | 🟡 profitability simulator in core (matches the spec example) · ⬜ everything else |
| 9 Finance | | ⬜ (currency/rate primitives in core only) |
| 10 Intelligence | | ⬜ |
| 11 Offline sync | Outbox engine, backoff, idempotency, conflict → failed (never overwritten), 4-state status model | ✅ engine + server idempotency · 🟡 SQLite store written but **not run on a device** · ⬜ UI wiring of the sync status |
| 12 Reports / i18n | AR/FR/EN with RTL, key-parity test | ✅ i18n/RTL (browser-verified) · ⬜ PDF/CSV/Excel |
| 13 Admin & licensing tools | License generator CLI | ✅ CLI · ⬜ web admin portal, Windows installer/EXE packaging |
| 14 Final testing & deploy | | ⬜ APK, security audit, deployment, perf |

Unbuilt sections in the app show an explicit "planned" screen and save nothing.

## Known gaps & decisions to review
* **No APK yet.** This environment has no Android SDK/JDK toolchain for Gradle; `npx cap add android` + Android Studio (or a CI image with the SDK) is required. The web bundle is 107 kB gzip.
* **ORM:** SQL-first migrations + parameterised queries instead of Drizzle/Prisma. Drizzle schema can be generated later; chosen to keep the Worker bundle and CPU small.
* **Tenant isolation** is enforced in the API (business id only from the verified token), composite FKs, and tested. Postgres Row-Level Security is *not* yet enabled (defence in depth, planned).
* **Pooling:** Workers Free = 10 ms CPU / 50 subrequests per request; Hyperdrive Free is capped per day. PBKDF2 (100k iterations, the Workers maximum) may exceed 10 ms CPU on login → plan on **Workers Paid** for production. Neon Free: 1 GB / 100 CU-h, auto-suspends after 5 min (cold-start latency on first request).
* Sync batches are capped at 50 ops/request for the same reason.
* Money is integer millimes (3 decimals), quantity integer grams. Rates must be user-entered; nothing is invented.
* The session refresh token is stored via Android Keystore-backed secure storage (plugin) – device-verified: no.
* Local SQLite is not encrypted at rest yet (`no-encryption`); sensitive keys are not stored in it.
