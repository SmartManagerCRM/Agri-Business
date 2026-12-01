import type { Context } from 'hono';
import type { Db } from './db.js';
import { can } from './permissions.js';
import { customerStatement, financeSummary, payables, profitability, receivables, supplierStatement } from './finance.js';
import { coldRoomUsage, dashboard, priceBook, recommendations, refreshAlerts, simulateProfit, stockRows } from './insights.js';
import { REPORT_NAMES, buildReport, toCsv } from './reports.js';
import { ask } from './assistant.js';
import { FINANCE_INTENTS } from './assistant-plus.js';

type H = { db: Db; need: (perm: string) => any; err: (c: Context, s: number, code: string, msg?: string) => Response; now: () => number };
const auth = (c: Context) => c.get('auth') as any;
const param = (c: Context, k: string) => String(c.req.param(k) ?? '');
const bid = (c: Context) => auth(c).actor.businessId as string;
const DAY = 86_400_000;
const range = (c: Context, now: number) => { const f = Number(c.req.query('from')), t = Number(c.req.query('to')); return { from: Number.isFinite(f) && c.req.query('from') ? f : now - 365 * DAY, to: (Number.isFinite(t) && c.req.query('to') ? t : now) + DAY /* entries are dated at noon of their day: today's must count */ }; };
const REPORT_PERM: Record<string, string> = { stock: 'stock.read', crates: 'crates.read', ledger: 'stock.read', losses: 'stock.read', purchases: 'purchase.read', sales: 'sales.read', expenses: 'finance.read', payments: 'finance.read', payables: 'finance.read', receivables: 'finance.read', 'lot-profit': 'finance.read' };

export function registerAnalytics(app: any, { db, need, err, now }: H) {
  app.get('/v1/finance/summary', need('finance.read'), async (c: Context) => { const r = range(c, now()); return c.json(await financeSummary(db, bid(c), r.from, r.to)); });
  app.get('/v1/finance/payables', need('finance.read'), async (c: Context) => c.json(await payables(db, bid(c))));
  app.get('/v1/finance/receivables', need('finance.read'), async (c: Context) => c.json(await receivables(db, bid(c))));
  app.get('/v1/finance/profitability', need('finance.read'), async (c: Context) => {
    const level = c.req.query('level') ?? 'product'; if (!['lot', 'product', 'company'].includes(level)) return err(c, 400, 'invalid_value', 'level must be lot, product or company');
    const r = range(c, now()); const { priceFor } = await priceBook(db, bid(c));
    return c.json({ level, period: r, kind: 'realised figures are actual; "estimate" fields are forecasts from user-entered market prices', rows: await profitability(db, bid(c), level as any, r.from, r.to, (pid) => priceFor(pid)?.perKg ?? null) });
  });
  app.get('/v1/suppliers/:id/statement', need('suppliers.read'), async (c: Context) => { const s = await supplierStatement(db, bid(c), param(c, 'id')); return s ? c.json(s) : err(c, 404, 'not_found'); });
  app.get('/v1/customers/:id/statement', need('customers.read'), async (c: Context) => { const s = await customerStatement(db, bid(c), param(c, 'id')); return s ? c.json(s) : err(c, 404, 'not_found'); });

  app.get('/v1/analytics/dashboard', need('stock.read'), async (c: Context) => {
    const a = auth(c); const r = range(c, now()); const d: any = await dashboard(db, bid(c), now(), { ...r, productId: c.req.query('productId') ?? null });
    if (!can(a.role, a.perms, 'finance.read')) { d.financial = null; d.insights.most_profitable_products = []; d.insights.best_lots = []; d.charts.purchases_vs_sales = []; d.charts.monthly_profitability = []; d.charts.sales_performance = []; d.charts.expenses_breakdown = []; d.charts.inventory_value = d.charts.inventory_value.map((x: any) => ({ ...x, cost: null, estimated_value: null })); }
    await refreshAlerts(db, bid(c), now()); d.alerts = { unread: Number((await db.query('SELECT COUNT(*)::int n FROM notifications WHERE business_id=$1 AND resolved_at IS NULL AND read_at IS NULL', [bid(c)]))[0].n) };
    return c.json(d);
  });
  app.get('/v1/analytics/recommendations', need('stock.read'), async (c: Context) => c.json(await recommendations(db, bid(c), now(), { plannedDays: Number(c.req.query('plannedDays')) || undefined })));

  app.get('/v1/market/overview', need('market.read'), async (c: Context) => {
    const { infos } = await priceBook(db, bid(c)); const names = new Map((await db.query('SELECT id, name FROM products WHERE business_id=$1', [bid(c)])).map((p: any) => [p.id, p.name]));
    return c.json(infos.map((i) => ({ product_id: i.product_id, product_name: names.get(i.product_id), grade: i.grade, market: i.market, price_per_kg_millimes: i.perKg, retail_per_kg_millimes: i.retailPerKg, price_date: i.date, previous_per_kg_millimes: i.prevPerKg, trend_per_day_millimes: i.trendPerDay })));
  });
  app.get('/v1/market/history', need('market.read'), async (c: Context) => c.json(await db.query(`SELECT id, grade, market, price_date::float8 price_date, ROUND(COALESCE(wholesale_millimes,0)*fx_rate)::float8 wholesale_millimes, ROUND(COALESCE(retail_millimes,0)*fx_rate)::float8 retail_millimes, currency, source
    FROM market_prices WHERE business_id=$1 AND NOT deleted AND product_id=$2 AND ($3::text IS NULL OR grade=$3) ORDER BY price_date`, [bid(c), c.req.query('productId'), c.req.query('grade') ?? null])));
  app.get('/v1/market/simulate', need('market.read'), async (c: Context) => {
    const q = Object.fromEntries(new URL(c.req.url).searchParams); if (!q.productId) return err(c, 400, 'missing_field', 'productId required');
    const r: any = await simulateProfit(db, bid(c), now(), q); return r.error ? err(c, 400, r.error, 'no stock or lot cost to base the simulation on: pass purchasePerKg or costPerKg') : c.json(r);
  });

  app.get('/v1/notifications', need('notifications.read'), async (c: Context) => {
    await refreshAlerts(db, bid(c), now());
    const rows = await db.query(`SELECT id::float8 id, kind, severity, params, created_at::float8 created_at, read_at::float8 read_at FROM notifications WHERE business_id=$1 AND resolved_at IS NULL ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, created_at DESC LIMIT 200`, [bid(c)]);
    return c.json({ unread: rows.filter((r: any) => r.read_at === null).length, items: rows });
  });
  app.post('/v1/notifications/read-all', need('notifications.read'), async (c: Context) => { await db.query('UPDATE notifications SET read_at=$2 WHERE business_id=$1 AND read_at IS NULL', [bid(c), now()]); return c.json({ ok: true }); });
  app.post('/v1/notifications/:id/read', need('notifications.read'), async (c: Context) => { await db.query('UPDATE notifications SET read_at=$3 WHERE business_id=$1 AND id=$2', [bid(c), param(c, 'id'), now()]); return c.json({ ok: true }); });

  app.get('/v1/reports', need('reports.read'), async (c: Context) => { const a = auth(c); return c.json(REPORT_NAMES.filter((n) => can(a.role, a.perms, REPORT_PERM[n]))); });
  app.get('/v1/reports/:name', need('reports.read'), async (c: Context) => {
    const a = auth(c); const name = param(c, 'name'); const perm = REPORT_PERM[name]; if (!perm) return err(c, 404, 'not_found');
    if (!can(a.role, a.perms, perm)) return err(c, 403, 'forbidden', `missing permission ${perm}`);
    const r = range(c, now()); const rep = await buildReport(db, bid(c), name, r.from, r.to); if (!rep) return err(c, 404, 'not_found');
    if (c.req.query('format') === 'csv') return new Response(toCsv(rep), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="smartmanager-${name}.csv"`, 'cache-control': 'no-store' } });
    return c.json(rep);
  });

  app.post('/v1/assistant', need('assistant.read'), async (c: Context) => {
    const b = await c.req.json().catch(() => ({} as any)); const text = String(b.q ?? '').slice(0, 300); if (!text.trim()) return err(c, 400, 'missing_field', 'q required');
    const a = auth(c); const lang = ['en', 'fr', 'ar'].includes(b.lang) ? b.lang : 'en'; const res: any = await ask(db, bid(c), text, now(), { lang, ctx: b.ctx && typeof b.ctx === 'object' ? { productId: typeof b.ctx.productId === 'string' ? b.ctx.productId : undefined } : undefined });
    // the assistant only sees what the user is allowed to see
    if (!can(a.role, a.perms, 'finance.read')) { if (FINANCE_INTENTS.has(res.intent)) return err(c, 403, 'forbidden', 'missing permission finance.read'); }
    return c.json(res);
  });

  /** Everything the visual warehouse map needs in one call: warehouse > cold room > zone > location > crates/products. */
  app.get('/v1/warehouse/map', need('warehouse.read'), async (c: Context) => {
    const b = bid(c); const rooms = await coldRoomUsage(db, b); const stock = await stockRows(db, b);
    const whs = await db.query('SELECT id, name, address FROM warehouses WHERE business_id=$1 AND NOT deleted ORDER BY name', [b]);
    const locs = await db.query('SELECT id, warehouse_id, cold_room_id, zone, rack, shelf, label, capacity_g::float8 capacity_g FROM locations WHERE business_id=$1 AND NOT deleted ORDER BY label', [b]);
    const crates = await db.query(`SELECT c.id, c.code, c.status, c.net_g::float8 net_g, c.max_g::float8 max_g, c.location_id, p.name product_name FROM crates c LEFT JOIN products p ON p.business_id=c.business_id AND p.id=c.product_id WHERE c.business_id=$1 AND NOT c.deleted AND c.location_id IS NOT NULL ORDER BY c.code`, [b]);
    const occ = (cap: number, stored: number) => (cap > 0 ? Math.round((stored / cap) * 1000) / 10 : null);
    const colour = (pct: number | null) => (pct === null ? 'unknown' : pct >= 90 ? 'red' : pct >= 70 ? 'amber' : 'green');
    const locView = (l: any) => { const s = stock.filter((r: any) => r.location_id === l.id); const stored = s.reduce((x: number, r: any) => x + r.qty, 0); const pct = occ(l.capacity_g, stored);
      return { ...l, stored_g: stored, occupancy_pct: pct, colour: colour(pct), products: [...new Set(s.map((r: any) => r.product_name))], crates: crates.filter((k: any) => k.location_id === l.id) }; };
    const zonesOf = (ls: any[]) => { const m = new Map<string, any[]>(); for (const l of ls) (m.get(l.zone ?? '—') ?? m.set(l.zone ?? '—', []).get(l.zone ?? '—')!).push(locView(l)); return [...m.entries()].map(([zone, locations]) => { const stored = locations.reduce((x, l) => x + l.stored_g, 0), cap = locations.reduce((x, l) => x + l.capacity_g, 0); return { zone, stored_g: stored, capacity_g: cap, occupancy_pct: occ(cap, stored), colour: colour(occ(cap, stored)), locations }; }); };
    return c.json(whs.map((w: any) => ({ ...w, cold_rooms: rooms.filter((r: any) => r.warehouse_id === w.id).map((r: any) => { const pct = occ(r.capacity_g, r.stored_g);
      const alarm = (r.temp !== null && ((r.tmin !== null && r.temp < r.tmin) || (r.tmax !== null && r.temp > r.tmax))) || (r.humidity !== null && ((r.hmin !== null && r.humidity < r.hmin) || (r.hmax !== null && r.humidity > r.hmax)));
      return { ...r, occupancy_pct: pct, colour: colour(pct), alarm, available_g: Math.max(0, r.capacity_g - r.stored_g), zones: zonesOf(locs.filter((l: any) => l.cold_room_id === r.id)) }; }), other_locations: zonesOf(locs.filter((l: any) => l.warehouse_id === w.id && !l.cold_room_id)) })));
  });
}
