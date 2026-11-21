# Security & testing

## Controls
* bcrypt password hashing, 10+ char policy, lockout after 5 failures (15 min), HS256 signed httpOnly/SameSite cookies, login/register throttling.
* RBAC: `<module>.view|manage` + special permissions; custom roles and per-user extras; plan **features** gate modules; plan **limits** (users, warehouses) enforced server-side. Every server action re-checks permission, feature and subscription status.
* Tenant isolation: RLS on all tenant tables + tenant-scoped queries + tenant-prefixed file keys (`/api/files` checks the prefix). Ownership of referenced ids is validated.
* Immutable ledgers (stock, audit, crate movements) via DB triggers; audit log of every create/update/delete/payment/adjustment.
* Security headers, upload type/size whitelist, CSV-injection guard in exports, secrets only via env.
* Known limitations: in-memory login throttle (per instance); no e-mail verification/password-reset flow yet (Super Admin / owner can reset passwords); PDF export is Latin text only (use browser print for Arabic).

## Automated tests (`npm test`, real PostgreSQL)
* purchasing costs, lots, FX rule, partial payments · reception → ledger · crate capacity/consistency · lost-crate write-off · ledger immutability · adjustments/transfers/write-offs · FIFO vs FEFO · **concurrent withdrawals never oversell**
* processing (multi-lot traceability, cost conservation) · packaging (finished goods, cost/kg, cost/carton, materials) · sales (partial delivery, atomic failure, invoices, partial payments) · multi-currency
* dashboard numbers vs records, filters, lot profitability, market-price-based estimates, storage-economics rules, alert engine + de-duplication, storage-cost integration, profit calculator (spec example)
* **tenant isolation under RLS** (reads, inserts, updates, deletes, cross-tenant ids, no-context access)
A Playwright smoke run (register → full lifecycle → every page and every report export) was executed during development.
Manual checklist before go-live: HTTPS + camera scanning on a real phone, print crate labels on your label printer, restore a backup, review role permissions, change all default secrets.
