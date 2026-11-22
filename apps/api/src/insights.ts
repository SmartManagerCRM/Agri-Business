import type { Tx } from './db.js';
import { simulate } from '@smartmanager/core';
import { financeSummary, payables, profitability, receivables, revenueEvents } from './finance.js';

const DAY = 86_400_000, R = Math.round;
export interface PriceInfo { perKg: number; date: number; market: string; grade: string | null; prevPerKg: number | null; trendPerDay: number | null; retailPerKg: number | null }

export async function stockRows(db: Tx, bid: string) {
  return db.query(`SELECT b.bucket_key, b.product_id, p.name product_name, b.lot_id, l.lot_number, b.grade, b.location_id, b.pack_format, b.crate_id, b.received_at::float8 received_at, b.deadline::float8 deadline,
      b.qty_g::float8 qty, b.cost_millimes::float8 cost, COALESCE(l.max_storage_days, p.max_storage_days) max_days, loc.cold_room_id, loc.warehouse_id, loc.label location_label
    FROM inventory_balances b JOIN products p ON p.business_id=b.business_id AND p.id=b.product_id JOIN purchase_lots l ON l.business_id=b.business_id AND l.id=b.lot_id
      LEFT JOIN locations loc ON loc.business_id=b.business_id AND loc.id=b.location_id WHERE b.business_id=$1 AND b.qty_g>0`, [bid]);
}

/** Latest manually entered market price per product/grade/market, plus the previous entry of the same series for trend. Nothing is ever invented. */
export async function priceBook(db: Tx, bid: string) {
  const rows = await db.query(`SELECT product_id, grade, market, price_date::float8 price_date, wholesale_millimes::float8 w, retail_millimes::float8 r, fx_rate::float8 fx, rn FROM (
      SELECT *, ROW_NUMBER() OVER (PARTITION BY product_id, COALESCE(grade,''), market ORDER BY price_date DESC, id DESC) rn FROM market_prices WHERE business_id=$1 AND NOT deleted) t WHERE rn<=2`, [bid]);
  const per = (r: any) => (r.w ?? r.r) === null || (r.w ?? r.r) === undefined ? null : R((r.w ?? r.r) * r.fx);
  const latest = rows.filter((r: any) => r.rn === 1);
  const infos = latest.map((r: any): PriceInfo & { product_id: string } => {
    const prev = rows.find((p: any) => p.rn === 2 && p.product_id === r.product_id && (p.grade ?? '') === (r.grade ?? '') && p.market === r.market);
    const cur = per(r), pv = prev ? per(prev) : null;
    const days = prev ? (r.price_date - prev.price_date) / DAY : 0;
    return { product_id: r.product_id, perKg: cur ?? 0, date: r.price_date, market: r.market, grade: r.grade, retailPerKg: r.r ? R(r.r * r.fx) : null, prevPerKg: pv, trendPerDay: pv !== null && cur !== null && days >= 1 ? (cur - pv) / days : null }   /* <1 day apart says nothing about a daily trend */;
  }).filter((i) => i.perKg > 0);
  const priceFor = (productId: string, grade?: string | null): PriceInfo | null => {
    const mine = infos.filter((i) => i.product_id === productId); if (!mine.length) return null;
    const pool = (grade && mine.filter((i) => i.grade === grade).length ? mine.filter((i) => i.grade === grade) : mine.filter((i) => !i.grade).length ? mine.filter((i) => !i.grade) : mine);
    return pool.sort((a, b) => b.date - a.date)[0];
  };
  return { infos, priceFor };
}

async function lossHistory(db: Tx, bid: string, productId: string) {
  const one = async (sql: string) => Number((await db.query(sql, [bid, productId]))[0]?.v ?? 0);
  const ledger = await one(`SELECT COALESCE(SUM(-t.delta_qty_g),0)::float8 v FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id WHERE t.business_id=$1 AND l.product_id=$2 AND t.type IN ('LOSS','DAMAGE')`);
  const proc = await one(`SELECT COALESCE(SUM(loss_g+damaged_g),0)::float8 v FROM processing_ops WHERE business_id=$1 AND product_id=$2`);
  const recv = await one(`SELECT COALESCE(SUM(r.rejected_g+r.damaged_g),0)::float8 v FROM receptions r JOIN purchase_lots l ON l.business_id=r.business_id AND l.id=r.lot_id WHERE r.business_id=$1 AND l.product_id=$2`);
  const received = await one(`SELECT COALESCE(SUM(r.received_g),0)::float8 v FROM receptions r JOIN purchase_lots l ON l.business_id=r.business_id AND l.id=r.lot_id WHERE r.business_id=$1 AND l.product_id=$2`);
  return { ledger, processing: proc, reception: recv, total: ledger + proc + recv, received, ratePct: received > 0 ? Math.min(50, ((ledger + proc + recv) / received) * 100) : 0 };
}

export async function storageCostPerKgDay(db: Tx, bid: string, now: number, storedG: number) {
  if (storedG <= 0) return 0;
  const v = Number((await db.query(`SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM expenses WHERE business_id=$1 AND NOT deleted AND category IN ('storage','electricity') AND incurred_at BETWEEN $2 AND $3`, [bid, now - 30 * DAY, now]))[0].v);
  return v / (storedG / 1000) / 30;
}

export async function recommendations(db: Tx, bid: string, now: number, opts: { plannedDays?: number } = {}) {
  const biz = (await db.query('SELECT alert_days_before d FROM businesses WHERE id=$1', [bid]))[0]; const alertDays = Number(biz?.d ?? 7);
  const rows = await stockRows(db, bid); const { priceFor } = await priceBook(db, bid);
  const totalG = rows.reduce((s: number, r: any) => s + r.qty, 0); const storageDay = await storageCostPerKgDay(db, bid, now, totalG);
  const byProduct = new Map<string, any[]>(); for (const r of rows) (byProduct.get(r.product_id) ?? byProduct.set(r.product_id, []).get(r.product_id)!).push(r);
  const out: any[] = []; const planned = opts.plannedDays ?? 14;
  for (const [pid, rs] of byProduct) {
    const qty = rs.reduce((s, r) => s + r.qty, 0), cost = rs.reduce((s, r) => s + r.cost, 0);
    const avgAge = rs.reduce((s, r) => s + ((now - r.received_at) / DAY) * r.qty, 0) / qty, oldest = Math.max(...rs.map((r) => (now - r.received_at) / DAY));
    const deadlines = rs.map((r) => r.deadline).filter((d) => d !== null) as number[]; const nearest = deadlines.length ? Math.min(...deadlines) : null;
    const maxDays = rs.map((r) => r.max_days).filter(Boolean).reduce((m: number | null, d: number) => (m === null ? d : Math.min(m, d)), null as number | null);
    const costPerKg = R((cost * 1000) / qty); const loss = await lossHistory(db, bid, pid); const price = priceFor(pid);
    const daysToDeadline = nearest === null ? null : (nearest - now) / DAY; const ageRatio = maxDays ? oldest / maxDays : null;
    const urgentReason = daysToDeadline !== null && daysToDeadline <= alertDays ? (daysToDeadline < 0 ? 'past_deadline' : 'deadline_near') : ageRatio !== null && ageRatio >= 0.8 ? 'old_stock' : null;
    const sim = simulate({ purchasePerKg: costPerKg, acquisitionPerKg: 0, storagePerKg: R(storageDay * planned), processingPerKg: 0, packagingPerKg: 0, marketPricePerKg: price?.perKg ?? 0, expectedLossPct: Math.min(loss.ratePct, 50) });
    const margin = price ? price.perKg - sim.minProfitablePrice : null;
    const deterioration = price ? (price.perKg * loss.ratePct) / 100 / 30 : 0;
    const holdPerKgDay = price && price.trendPerDay !== null ? price.trendPerDay - storageDay - deterioration : null;
    let action: string, reason: string;
    if (urgentReason) { action = 'sell_now'; reason = urgentReason; }
    else if (!price) { action = 'enter_price'; reason = 'no_market_price'; }
    else if ((margin as number) <= 0) { action = 'wait_for_price'; reason = 'below_minimum_price'; }
    else if (holdPerKgDay === null) { action = 'sell_soon'; reason = 'profitable_no_trend_data'; }
    else if (holdPerKgDay > 0) { action = 'hold'; reason = 'storage_pays'; }
    else { action = 'sell_soon'; reason = 'storage_does_not_pay'; }
    const rank: Record<string, number> = { sell_now: 0, sell_soon: 1, wait_for_price: 2, enter_price: 3, hold: 4 };
    out.push({ product_id: pid, product_name: rs[0].product_name, action, reason, rank: rank[action],
      actual: { qty_g: qty, cost_millimes: cost, cost_per_kg_millimes: costPerKg, avg_age_days: Math.round(avgAge * 10) / 10, oldest_age_days: Math.round(oldest * 10) / 10, max_storage_days: maxDays, days_to_deadline: daysToDeadline === null ? null : Math.round(daysToDeadline * 10) / 10,
        recorded_loss_g: loss.total, loss_rate_pct: Math.round(loss.ratePct * 100) / 100, storage_cost_per_kg_day_millimes: Math.round(storageDay * 100) / 100 },
      forecast: { kind: 'forecast', market_price_per_kg_millimes: price?.perKg ?? null, market_price_date: price?.date ?? null, market: price?.market ?? null, trend_per_day_millimes: price?.trendPerDay ?? null,
        minimum_selling_price_millimes: sim.minProfitablePrice, margin_per_kg_millimes: margin, projected_profit_millimes: margin === null ? null : R((qty * margin) / 1000), hold_gain_per_kg_day_millimes: holdPerKgDay === null ? null : Math.round(holdPerKgDay * 100) / 100, planned_storage_days: planned } });
  }
  return out.sort((a, b) => a.rank - b.rank || (b.actual.oldest_age_days - a.actual.oldest_age_days));
}

export async function coldRoomUsage(db: Tx, bid: string) {
  return db.query(`SELECT cr.id, cr.name, cr.warehouse_id, w.name warehouse_name, cr.capacity_g::float8 capacity_g, cr.status, cr.temp_min_c::float8 tmin, cr.temp_max_c::float8 tmax, cr.humidity_min::float8 hmin, cr.humidity_max::float8 hmax,
      cr.current_temp_c::float8 temp, cr.current_humidity::float8 humidity, cr.reading_at::float8 reading_at,
      COALESCE((SELECT SUM(b.qty_g) FROM inventory_balances b JOIN locations loc ON loc.business_id=b.business_id AND loc.id=b.location_id WHERE b.business_id=cr.business_id AND loc.cold_room_id=cr.id AND b.qty_g>0),0)::float8 stored_g
    FROM cold_rooms cr JOIN warehouses w ON w.business_id=cr.business_id AND w.id=cr.warehouse_id WHERE cr.business_id=$1 AND NOT cr.deleted ORDER BY w.name, cr.name`, [bid]);
}
const outOfRange = (r: any) => (r.temp !== null && ((r.tmin !== null && r.temp < r.tmin) || (r.tmax !== null && r.temp > r.tmax))) || (r.humidity !== null && ((r.hmin !== null && r.humidity < r.hmin) || (r.hmax !== null && r.humidity > r.hmax)));

export async function dashboard(db: Tx, bid: string, now: number, f: { from: number; to: number; productId?: string | null }) {
  const stock = (await stockRows(db, bid)).filter((r: any) => !f.productId || r.product_id === f.productId);
  const { infos, priceFor } = await priceBook(db, bid); const rooms = await coldRoomUsage(db, bid); const alertDays = Number((await db.query('SELECT alert_days_before d FROM businesses WHERE id=$1', [bid]))[0]?.d ?? 7);
  const fin = await financeSummary(db, bid, f.from, f.to); const ev = (await revenueEvents(db, bid));
  const evP = f.productId ? [] : ev; // product filter handled through profitability below
  const totalG = stock.reduce((s: number, r: any) => s + r.qty, 0), acqValue = stock.reduce((s: number, r: any) => s + r.cost, 0);
  let estValue = 0, pricedG = 0, potential = 0;
  for (const r of stock) { const p = priceFor(r.product_id, r.grade); if (p) { const v = R((r.qty * p.perKg) / 1000); estValue += v; pricedG += r.qty; potential += v - r.cost; } else estValue += r.cost; }
  const lotsActive = new Set(stock.map((r: any) => r.lot_id)).size;
  const crateRows = await db.query(`SELECT status, COUNT(*)::int n FROM crates WHERE business_id=$1 AND NOT deleted GROUP BY status`, [bid]); const crates = Object.fromEntries(crateRows.map((r: any) => [r.status, r.n]));
  const lotFilter = f.productId ?? null;
  const purchases = Number((await db.query(`SELECT COALESCE(SUM(ROUND(gross_qty_g::numeric*unit_price_millimes/1000)+expenses_millimes),0)::float8 v FROM purchase_lots WHERE business_id=$1 AND purchased_at BETWEEN $2 AND $3 AND ($4::text IS NULL OR product_id=$4)`, [bid, f.from, f.to, lotFilter]))[0].v);
  const salesValue = Number((await db.query(`SELECT COALESCE(SUM(ROUND(l.qty_g::numeric*l.unit_price_millimes/1000)),0)::float8 v FROM sales_orders o JOIN sales_lines l ON l.business_id=o.business_id AND l.order_id=o.id WHERE o.business_id=$1 AND o.status IN ('confirmed','closed') AND o.created_at BETWEEN $2 AND $3 AND ($4::text IS NULL OR l.product_id=$4)`, [bid, f.from, f.to, lotFilter]))[0].v);
  const losses = await db.query(`SELECT 'ledger' src, COALESCE(SUM(-t.delta_qty_g),0)::float8 g FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id WHERE t.business_id=$1 AND t.type IN ('LOSS','DAMAGE') AND ($2::text IS NULL OR l.product_id=$2)
    UNION ALL SELECT 'processing', COALESCE(SUM(loss_g+damaged_g),0)::float8 FROM processing_ops WHERE business_id=$1 AND ($2::text IS NULL OR product_id=$2)
    UNION ALL SELECT 'reception', COALESCE(SUM(r.rejected_g+r.damaged_g),0)::float8 FROM receptions r JOIN purchase_lots l ON l.business_id=r.business_id AND l.id=r.lot_id WHERE r.business_id=$1 AND ($2::text IS NULL OR l.product_id=$2)`, [bid, lotFilter]);
  const approaching = new Set<string>(), inspect = new Set<string>(), expired = new Set<string>();
  const alarmRooms = new Set(rooms.filter(outOfRange).map((r: any) => r.id));
  for (const r of stock) {
    if (r.deadline !== null) { const d = (r.deadline - now) / DAY; if (d < 0) expired.add(r.product_id); else if (d <= alertDays) approaching.add(r.product_id); }
    const age = (now - r.received_at) / DAY;
    if ((r.max_days && age >= 0.8 * r.max_days) || (r.cold_room_id && alarmRooms.has(r.cold_room_id))) inspect.add(r.lot_id);
  }
  const recs = (await recommendations(db, bid, now)).filter((r) => !f.productId || r.product_id === f.productId);
  const prof = (await profitability(db, bid, 'product', f.from, f.to, (pid) => priceFor(pid)?.perKg ?? null)) as any[];
  const lotsProf = (await profitability(db, bid, 'lot', f.from, f.to, (pid) => priceFor(pid)?.perKg ?? null)) as any[];
  const month = (ms: number) => new Date(ms).toISOString().slice(0, 7);
  const months = new Map<string, any>(); const m = (k: string) => months.get(k) ?? months.set(k, { month: k, purchases: 0, sales: 0, cogs: 0, expenses: 0 }).get(k);
  for (const r of await db.query(`SELECT purchased_at::float8 at, (ROUND(gross_qty_g::numeric*unit_price_millimes/1000)+expenses_millimes)::float8 v FROM purchase_lots WHERE business_id=$1 AND purchased_at BETWEEN $2 AND $3 AND ($4::text IS NULL OR product_id=$4)`, [bid, f.from, f.to, lotFilter])) m(month(r.at)).purchases += r.v;
  for (const e of evP.filter((e) => e.at >= f.from && e.at <= f.to)) { m(month(e.at)).sales += e.revenue; m(month(e.at)).cogs += e.cogs; }
  for (const r of await db.query(`SELECT incurred_at::float8 at, amount_millimes::float8 v FROM expenses WHERE business_id=$1 AND NOT deleted AND incurred_at BETWEEN $2 AND $3`, [bid, f.from, f.to])) m(month(r.at)).expenses += r.v;
  const series = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((x) => ({ ...x, gross_profit: x.sales - x.cogs, net_result: x.sales - x.cogs - x.expenses }));
  const byProd = new Map<string, any>(); for (const r of stock) { const c = byProd.get(r.product_id) ?? { product_id: r.product_id, product_name: r.product_name, qty_g: 0, cost: 0, value: 0 }; c.qty_g += r.qty; c.cost += r.cost; const p = priceFor(r.product_id, r.grade); c.value += p ? R((r.qty * p.perKg) / 1000) : r.cost; byProd.set(r.product_id, c); }
  const buckets = [[0, 7, '0-7'], [8, 14, '8-14'], [15, 30, '15-30'], [31, 60, '31-60'], [61, 1e9, '60+']] as const;
  const aging = buckets.map(([lo, hi, label]) => ({ bucket: label, qty_g: stock.filter((r: any) => { const a = Math.floor((now - r.received_at) / DAY); return a >= lo && a <= hi; }).reduce((s: number, r: any) => s + r.qty, 0) }));
  const trending = infos.map((i) => ({ product_id: i.product_id, market: i.market, perKg: i.perKg, trendPerDay: i.trendPerDay })).filter((i) => i.trendPerDay !== null);
  const storedTotal = rooms.reduce((s: number, r: any) => s + r.stored_g, 0), capTotal = rooms.reduce((s: number, r: any) => s + r.capacity_g, 0);
  const whMap = new Map<string, any>(); for (const r of rooms) { const c = whMap.get(r.warehouse_id) ?? { warehouse_id: r.warehouse_id, name: r.warehouse_name, stored_g: 0, capacity_g: 0 }; c.stored_g += r.stored_g; c.capacity_g += r.capacity_g; whMap.set(r.warehouse_id, c); }
  const nameOf = (id: string) => stock.find((r: any) => r.product_id === id)?.product_name ?? prof.find((p) => p.product_id === id)?.product_name ?? id;
  return {
    period: { from: f.from, to: f.to, productId: f.productId ?? null },
    financial: { inventory_acquisition_value: acqValue, estimated_inventory_value: estValue, estimate_coverage_pct: totalG ? Math.round((pricedG / totalG) * 100) : null, total_purchases: purchases, total_sales_ordered: salesValue, revenue_recognised: fin.profit.revenue,
      realized_gross_profit: fin.profit.grossProfit, estimated_potential_profit: pricedG ? potential : null, operating_expenses: fin.profit.operatingExpenses, net_operating_result: fin.profit.netOperatingResult, accounts_payable: fin.payables, accounts_receivable: fin.receivables, net_cash_flow: fin.cash.netCashFlow },
    inventory: { stored_g: totalG, active_lots: lotsActive, crates_occupied: crates.occupied ?? 0, crates_empty: crates.empty ?? 0, crates_other: Object.entries(crates).filter(([k]) => !['occupied', 'empty'].includes(k)).reduce((s, [, v]) => s + (v as number), 0),
      warehouse_utilization: [...whMap.values()].map((w) => ({ ...w, pct: w.capacity_g ? Math.round((w.stored_g / w.capacity_g) * 1000) / 10 : null })), cold_room_utilization: rooms.map((r: any) => ({ id: r.id, name: r.name, stored_g: r.stored_g, capacity_g: r.capacity_g, pct: r.capacity_g ? Math.round((r.stored_g / r.capacity_g) * 1000) / 10 : null, alarm: outOfRange(r) })),
      overall_utilization_pct: capTotal ? Math.round((storedTotal / capTotal) * 1000) / 10 : null, lots_requiring_inspection: inspect.size, products_approaching_deadline: [...approaching].map((id) => ({ product_id: id, name: nameOf(id) })), products_past_deadline: [...expired].map((id) => ({ product_id: id, name: nameOf(id) })),
      recorded_losses_g: losses.reduce((s: number, r: any) => s + r.g, 0), losses_breakdown: losses },
    insights: { most_profitable_products: [...prof].filter((p) => p.sold_g > 0).sort((a, b) => b.realized_gross_profit - a.realized_gross_profit).slice(0, 5), best_lots: [...lotsProf].filter((l) => l.sold_g > 0).sort((a, b) => (b.realized_margin_per_kg ?? 0) - (a.realized_margin_per_kg ?? 0)).slice(0, 5),
      rising_prices: trending.filter((t) => (t.trendPerDay as number) > 0).map((t) => ({ ...t, name: nameOf(t.product_id) })), declining_prices: trending.filter((t) => (t.trendPerDay as number) < 0).map((t) => ({ ...t, name: nameOf(t.product_id) })),
      recommended_to_sell: recs.filter((r) => r.action === 'sell_now' || r.action === 'sell_soon').slice(0, 5), needs_attention: recs.filter((r) => r.action === 'sell_now') },
    charts: { purchases_vs_sales: series.map((s) => ({ month: s.month, purchases: s.purchases, sales: s.sales })), monthly_profitability: series.map((s) => ({ month: s.month, gross_profit: s.gross_profit, net_result: s.net_result })),
      inventory_value: [...byProd.values()].map((p) => ({ product_id: p.product_id, name: p.product_name, cost: p.cost, estimated_value: p.value })), product_distribution: [...byProd.values()].map((p) => ({ product_id: p.product_id, name: p.product_name, qty_g: p.qty_g })),
      stock_aging: aging, storage_capacity: rooms.map((r: any) => ({ name: r.name, stored_g: r.stored_g, capacity_g: r.capacity_g })), sales_performance: prof.filter((p) => p.sold_g > 0).map((p) => ({ name: p.product_name, sales_value: p.sales_value, profit: p.realized_gross_profit })),
      expenses_breakdown: fin.profit.expensesByCategory.map((e: any) => ({ category: e.category, amount: e.amount })) },
  };
}

/** What-if profitability. Every figure can be overridden; market price comes only from user-entered data or the override. */
export async function simulateProfit(db: Tx, bid: string, now: number, q: Record<string, string | undefined>) {
  const productId = q.productId!; const num = (k: string) => (q[k] === undefined || q[k] === '' ? null : Number(q[k]));
  const lot = q.lotId ? (await db.query(`SELECT l.unit_price_millimes::float8 price, l.expenses_millimes::float8 exp, COALESCE(l.accepted_qty_g,0)::float8 acc, l.gross_qty_g::float8 gross FROM purchase_lots l WHERE l.business_id=$1 AND l.id=$2 AND l.product_id=$3`, [bid, q.lotId, productId]))[0] : null;
  const stock = (await stockRows(db, bid)).filter((r: any) => r.product_id === productId); const qty = stock.reduce((s: number, r: any) => s + r.qty, 0), cost = stock.reduce((s: number, r: any) => s + r.cost, 0);
  const purchasePerKg = num('purchasePerKg') ?? (lot ? lot.price : null);
  const acquisitionPerKg = num('acquisitionPerKg') ?? (lot ? R((lot.exp * 1000) / Math.max(lot.acc || lot.gross, 1)) : 0);
  const base = num('costPerKg') ?? (qty > 0 ? R((cost * 1000) / qty) : null);
  const totalStored = (await stockRows(db, bid)).reduce((s: number, r: any) => s + r.qty, 0); const storageDay = await storageCostPerKgDay(db, bid, now, totalStored);
  const days = num('storageDays') ?? 30; const storagePerKg = num('storagePerKg') ?? R(storageDay * days);
  const proc = num('processingPerKg') ?? 0, pack = num('packagingPerKg') ?? 0; const { priceFor } = await priceBook(db, bid); const mk = priceFor(productId, q.grade ?? null);
  const market = num('marketPerKg') ?? mk?.perKg ?? null; const target = num('targetPerKg');
  const purchase = purchasePerKg ?? base; if (purchase === null) return { error: 'no_cost_basis' };
  const parts = purchasePerKg !== null ? { purchasePerKg: purchase, acquisitionPerKg, storagePerKg, processingPerKg: proc, packagingPerKg: pack } : { purchasePerKg: purchase, acquisitionPerKg: 0, storagePerKg, processingPerKg: proc, packagingPerKg: pack };
  const res = simulate({ ...parts, marketPricePerKg: market ?? 0, expectedLossPct: num('expectedLossPct') ?? 0 });
  return { kind: 'forecast', inputs: { ...parts, storageDays: days, expectedLossPct: num('expectedLossPct') ?? 0 }, total_cost_per_kg: res.totalCostPerKg, minimum_profitable_price_per_kg: res.minProfitablePrice,
    market: market === null ? null : { price_per_kg: market, source: num('marketPerKg') !== null ? 'user_input' : 'latest_market_entry', date: num('marketPerKg') !== null ? null : mk?.date ?? null },
    margin_per_kg: market === null ? null : res.marginPerKg, margin_pct: market === null ? null : res.marginPct, target: target === null ? null : { price_per_kg: target, margin_per_kg: target - res.minProfitablePrice, reaches_minimum: target >= res.minProfitablePrice },
    stock_g: qty, projected_profit: market === null ? null : R((qty * (market - res.minProfitablePrice)) / 1000) };
}

/** Rule-based alerts, generated from real records. Conditions that clear are auto-resolved. */
export async function refreshAlerts(db: Tx, bid: string, now: number) {
  const want = new Map<string, { kind: string; severity: string; params: any }>();
  const add = (key: string, kind: string, severity: string, params: any) => want.set(key, { kind, severity, params });
  const alertDays = Number((await db.query('SELECT alert_days_before d FROM businesses WHERE id=$1', [bid]))[0]?.d ?? 7);
  for (const r of await coldRoomUsage(db, bid)) {
    if (outOfRange(r) && r.status === 'operational') add(`temp:${r.id}:${r.reading_at}`, 'temperature_out_of_range', 'critical', { cold_room: r.name, temp: r.temp, humidity: r.humidity, tmin: r.tmin, tmax: r.tmax });
    if (r.capacity_g > 0 && r.stored_g / r.capacity_g >= 0.9) add(`cap:${r.id}`, 'capacity_high', 'warning', { cold_room: r.name, pct: Math.round((r.stored_g / r.capacity_g) * 100) });
  }
  const lots = new Map<string, any>();
  for (const r of await stockRows(db, bid)) if (r.deadline !== null) { const c = lots.get(r.lot_id) ?? { lot: r.lot_number, product: r.product_name, deadline: r.deadline }; c.deadline = Math.min(c.deadline, r.deadline); lots.set(r.lot_id, c); }
  for (const [id, l] of lots) { const d = (l.deadline - now) / DAY; if (d < 0) add(`deadline:${id}:past`, 'storage_deadline_passed', 'critical', { lot: l.lot, product: l.product, days: Math.floor(-d) }); else if (d <= alertDays) add(`deadline:${id}:near`, 'storage_deadline_near', 'warning', { lot: l.lot, product: l.product, days: Math.ceil(d) }); }
  const { infos } = await priceBook(db, bid);
  for (const t of await db.query(`SELECT t.id, t.product_id, p.name product, t.grade, t.target_millimes::float8 target FROM price_targets t JOIN products p ON p.business_id=t.business_id AND p.id=t.product_id WHERE t.business_id=$1 AND NOT t.deleted`, [bid])) {
    const hit = infos.filter((i) => i.product_id === t.product_id && (!t.grade || i.grade === t.grade) && i.perKg >= t.target).sort((a, b) => b.date - a.date)[0];
    if (hit) add(`target:${t.id}:${hit.date}`, 'price_target_reached', 'info', { product: t.product, target: t.target, price: hit.perKg, market: hit.market });
  }
  for (const i of (await payables(db, bid)).items) if (i.due_at - now <= alertDays * DAY) add(`ap:${i.lot_id}:${i.due_at < now ? 'over' : 'soon'}`, i.due_at < now ? 'payable_overdue' : 'payable_due', i.due_at < now ? 'warning' : 'info', { lot: i.lot_number, supplier: i.supplier_name, amount: i.outstanding });
  for (const i of (await receivables(db, bid)).items) if (i.due_at < now) add(`ar:${i.order_id}`, 'receivable_overdue', 'warning', { order: i.order_no, customer: i.customer_name, amount: i.outstanding });
  const existing = await db.query(`SELECT dedupe_key, resolved_at FROM notifications WHERE business_id=$1`, [bid]); const have = new Map(existing.map((e: any) => [e.dedupe_key, e.resolved_at]));
  for (const [key, a] of want) {
    if (!have.has(key)) await db.query(`INSERT INTO notifications (business_id,kind,severity,params,dedupe_key,created_at) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [bid, a.kind, a.severity, JSON.stringify(a.params), key, now]);
    else if (have.get(key) !== null) await db.query(`UPDATE notifications SET resolved_at=NULL, read_at=NULL WHERE business_id=$1 AND dedupe_key=$2`, [bid, key]);
  }
  await db.query(`UPDATE notifications SET resolved_at=$3 WHERE business_id=$1 AND resolved_at IS NULL AND NOT (dedupe_key = ANY($2))`, [bid, [...want.keys()], now]);
}
