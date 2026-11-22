# Build status

Legend: ✅ built **and tested** · 🟡 built, verified only in a browser/PGlite (not on a physical phone / live traffic) · ⬜ not built

| # | Module | State | Notes |
|---|---|---|---|
| 1 | Dashboard | ✅ | All listed financial + inventory KPIs, 8 charts, filters (period, product), custom shortcuts, insights. Role-aware (operators don't see financials). |
| 2 | Products | ✅ | Editable, per-product storage type/temperature/humidity/storage days. Grades and pack formats are business-wide lists (not per product). |
| 3 | Purchases | ✅ | Server-numbered lots `LOT-YYYY-NNNNNN`, expense breakdown, multi-currency with stored rate, partial supplier payments. |
| 4 | Suppliers | ✅ | CRUD + statement (purchases, payments, balance). |
| 5 | Reception & quality | ✅ | Accepted/rejected/damaged, grade, partial deliveries, landed cost on accepted stock, optional straight-into-crates. Quality inspection = reception record (no separate inspection table). |
| 6 | Inventory | ✅ | Append-only ledger (DB trigger), FIFO/FEFO, partial withdrawals, transfers, adjustments with reason, physical count, loss/damage, reconciliation. |
| 7 | Plastic crates | ✅🟡 | Unique codes, capacity, single-lot rule, load/unload/transfer, statuses, history. QR + Code128 labels, camera scan (jsQR). **Camera scanning and Android printing are untested on a device.** |
| 8 | Warehouses | ✅ | Warehouse → cold room → zone/rack/shelf location, colour-coded map. |
| 9 | Cold rooms | ✅ | Capacity, ranges, manual temperature/humidity readings, alarms. Sensor integration not built (manual only, as specified for v1). |
| 10 | Processing | ✅ | Mass-balanced sorting, per-lot cost split exact to the millime, lot traceability. |
| 11 | Packaging | ✅ | Separate finished-goods balance per pack format, full cost per package/kg. |
| 12 | Market prices | ✅ | Manual entry only, history chart, targets with alerts, what-if simulator (spec example reproduced). No external feeds. |
| 13 | Sales | ✅ | Quotation → order → partial dispatch → payments → invoice; stock reduced only at dispatch; every kg traced to its lot. 5 printable documents. |
| 14 | Customers | ✅ | CRUD + statement. |
| 15 | Finance | ✅ | Profit (accrual, on delivery) and cash flow kept separate; AP/AR; expenses; exchange rates; profit by product/lot/company. |
| 16 | Reports | ✅ | 11 reports as CSV (Excel-safe, formula-injection protected) or print/PDF. No native .xlsx file. |
| 17 | Notifications | ✅ | Temperature, capacity, storage deadline, price target, payables/receivables due; auto-resolve. In-app only (no push). |
| 18 | Assistant | ✅ | Rule-based EN/FR/AR over your data, read-only, role-aware, no LLM. The optional LLM mode is not built. |
| 19 | Employees | ✅ | Roles, custom per-module access, suspend, password reset, device list/revoke. |
| 20 | Settings | ✅ | Business settings, lists, sync status (retry/discard), update check. |

## Platform
* **Licensing** ✅ Ed25519 licenses; one-file offline generator (`tools/license-tool`) with passphrase-locked key; revoke; publish app updates.
* **Offline sync** ✅ engine, idempotency, conflict handling; 🟡 the on-device SQLite outbox has never run on a real phone (browser uses a localStorage outbox).
* **i18n** ✅ AR/FR/EN with RTL; a test scans the source so no key can be missing.
* **APK** 🟡 builds and signs (debug key). Not launched on a phone from here.

## Known gaps (not hidden)
* **No on-device test.** Everything was verified with 69 API tests on Postgres, a browser E2E that drives the full business chain, and an AR/EN sweep of all 20 screens. Install on a phone and walk through it before relying on it.
* **Read cache is localStorage**, not SQLite (only the write outbox uses SQLite on device). Offline *reading* shows the last seen data; offline *writes* are queued.
* **Row-Level Security** is not enabled. Isolation is enforced in the API (business id only from the verified token), composite foreign keys and tests.
* **Local SQLite is unencrypted**; secrets (tokens) are in Android Keystore storage, not in SQLite.
* **Release signing** is yours to set up (`docs/ANDROID.md`); the shipped APK is debug-signed.
* **Workers Free** has a 10 ms CPU limit; password hashing worked in live tests but heavier endpoints (dashboard on big data) may need Workers Paid.
* **Not built:** admin web portal (the license tool covers licenses and updates), sensor/IoT feeds, push notifications, native .xlsx, LLM assistant, per-product grade/format lists.
