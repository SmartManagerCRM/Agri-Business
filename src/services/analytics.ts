import { sql } from "drizzle-orm";
import type { Tx } from "@/db";
import type { Ctx } from "./common";
import { getTenant } from "./common";
import { daysBetween, r2, r4 } from "@/lib/money";

export interface Filters { from?: string; to?: string; productId?: string; supplierId?: string; customerId?: string; warehouseId?: string; }

const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>): Promise<T[]> => (await tx.execute(q)).rows as T[];
const uuidOrNull = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
const dateOrNull = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

/* ----------------------------- inventory ----------------------------- */
export interface LotStockRow {
  lotId: string; lotNo: string; productId: string; productName: string; supplierId: string; supplierName: string; receivedAt: string | null; storageDeadline: string | null;
  qtyKg: number; valueBase: number; totalCostBase: number; acceptedKg: number; grossKg: number; costPerKgBase: number; lastInspectionAt: string | null; maxStorageDays: number | null;
  monthlyDeteriorationPct: number; ageDays: number; daysToDeadline: number | null; locations: string | null; status: string;
}

export async function lotsInStock(tx: Tx, ctx: Ctx, f: Filters = {}): Promise<LotStockRow[]> {
  const prod = uuidOrNull(f.productId), sup = uuidOrNull(f.supplierId), wh = uuidOrNull(f.warehouseId);
  const r = await rows<Omit<LotStockRow, "ageDays" | "daysToDeadline">>(tx, sql`
    select l.id as "lotId", l.lot_no as "lotNo", l.product_id as "productId", p.name as "productName", l.supplier_id as "supplierId", s.name as "supplierName",
      l.received_at as "receivedAt", l.storage_deadline as "storageDeadline", sum(b.qty_kg)::float8 as "qtyKg", sum(b.value_base)::float8 as "valueBase",
      l.total_cost_base::float8 as "totalCostBase", l.accepted_kg::float8 as "acceptedKg", l.gross_kg::float8 as "grossKg", l.cost_per_kg_base::float8 as "costPerKgBase",
      l.last_inspection_at as "lastInspectionAt", p.max_storage_days as "maxStorageDays", coalesce(p.monthly_deterioration_pct,0)::float8 as "monthlyDeteriorationPct",
      string_agg(distinct coalesce(cr.name, 'Receiving area'), ', ') as locations, l.status
    from inventory_balances b
    join purchase_lots l on l.id = b.lot_id
    join products p on p.id = l.product_id
    join suppliers s on s.id = l.supplier_id
    left join cold_rooms cr on cr.id = b.cold_room_id
    where b.tenant_id = ${ctx.tenantId} and (b.qty_kg > 0.0005 or b.units > 0.0005)
      ${prod ? sql`and l.product_id = ${prod}` : sql``} ${sup ? sql`and l.supplier_id = ${sup}` : sql``} ${wh ? sql`and cr.warehouse_id = ${wh}` : sql``}
    group by l.id, p.id, s.id
    order by l.received_at asc nulls last`);
  const now = new Date();
  return r.map((x) => ({
    ...x, receivedAt: x.receivedAt ? new Date(x.receivedAt).toISOString() : null,
    ageDays: x.receivedAt ? Math.max(0, daysBetween(x.receivedAt, now)) : 0,
    daysToDeadline: x.storageDeadline ? daysBetween(now, x.storageDeadline + "T00:00:00Z") : null,
  }));
}

export async function stockByProduct(tx: Tx, ctx: Ctx, f: Filters = {}) {
  const prod = uuidOrNull(f.productId), wh = uuidOrNull(f.warehouseId);
  return rows<{ productId: string; name: string; kg: number; value: number; lots: number }>(tx, sql`
    select p.id as "productId", p.name, sum(b.qty_kg)::float8 as kg, sum(b.value_base)::float8 as value, count(distinct b.lot_id)::int as lots
    from inventory_balances b join products p on p.id = b.product_id left join cold_rooms cr on cr.id = b.cold_room_id
    where b.tenant_id = ${ctx.tenantId} and (b.qty_kg > 0.0005 or b.units > 0.0005) ${prod ? sql`and b.product_id = ${prod}` : sql``} ${wh ? sql`and cr.warehouse_id = ${wh}` : sql``}
    group by p.id order by kg desc`);
}

/** Accrued storage cost per lot, integrated from the ledger (kg-days in each cold room × room rate). */
export async function storageCostByLot(tx: Tx, ctx: Ctx): Promise<Map<string, number>> {
  const t = await getTenant(tx, ctx);
  const ev = await rows<{ lotId: string; roomId: string; day: string; qty: number; rate: number | null }>(tx, sql`
    select it.lot_id as "lotId", it.cold_room_id as "roomId", date_trunc('day', it.created_at)::date::text as day, sum(it.qty_kg)::float8 as qty, max(cr.storage_cost_kg_day)::float8 as rate
    from inventory_transactions it join cold_rooms cr on cr.id = it.cold_room_id
    where it.tenant_id = ${ctx.tenantId} and it.cold_room_id is not null
    group by it.lot_id, it.cold_room_id, date_trunc('day', it.created_at) order by 1, 2, 3`);
  return integrateStorage(ev, new Date().toISOString().slice(0, 10), t.defaultStorageCostKgDay);
}

export function integrateStorage(ev: { lotId: string; roomId: string; day: string; qty: number; rate: number | null }[], today: string, defaultRate: number): Map<string, number> {
  const out = new Map<string, number>();
  const series = new Map<string, typeof ev>();
  for (const e of ev) { const k = `${e.lotId}|${e.roomId}`; (series.get(k) ?? series.set(k, []).get(k)!).push(e); }
  for (const [, list] of series) {
    list.sort((a, b) => a.day.localeCompare(b.day));
    let run = 0, cost = 0;
    for (let i = 0; i < list.length; i++) {
      run += list[i].qty;
      const nextDay = i + 1 < list.length ? list[i + 1].day : today;
      const days = Math.max(0, daysBetween(list[i].day + "T00:00:00Z", nextDay + "T00:00:00Z"));
      if (run > 0) cost += run * days * (list[i].rate ?? defaultRate);
    }
    out.set(list[0].lotId, (out.get(list[0].lotId) ?? 0) + cost);
  }
  return out;
}

/* ----------------------------- market prices ----------------------------- */
export interface PriceInfo { productId: string; priceKg: number; date: string; points: number; trendPctMonth: number | null; prevPriceKg: number | null; direction: "up" | "down" | "flat" | "unknown"; }

export async function fxMap(tx: Tx, ctx: Ctx): Promise<Map<string, number>> {
  const t = await getTenant(tx, ctx);
  const r = await rows<{ currency: string; rate: number }>(tx, sql`select distinct on (currency) currency, rate_to_base::float8 as rate from exchange_rates where tenant_id = ${ctx.tenantId} order by currency, effective_date desc, created_at desc`);
  const m = new Map(r.map((x) => [x.currency, x.rate]));
  m.set(t.baseCurrency, 1);
  return m;
}

/** Latest wholesale price per product (converted to base with the latest configured rate) and a simple trend. Only real, user-entered prices are used. */
export async function marketPriceInfo(tx: Tx, ctx: Ctx): Promise<Map<string, PriceInfo>> {
  const fx = await fxMap(tx, ctx);
  const r = await rows<{ productId: string; price: number; currency: string; date: string }>(tx, sql`
    select product_id as "productId", coalesce(wholesale_price, retail_price)::float8 as price, currency, price_date::text as date
    from market_prices where tenant_id = ${ctx.tenantId} and coalesce(wholesale_price, retail_price) is not null order by product_id, price_date asc, created_at asc`);
  const by = new Map<string, { price: number; date: string }[]>();
  for (const x of r) { const rate = fx.get(x.currency); if (!rate) continue; (by.get(x.productId) ?? by.set(x.productId, []).get(x.productId)!).push({ price: x.price * rate, date: x.date }); }
  const out = new Map<string, PriceInfo>();
  for (const [pid, list] of by) {
    const last = list[list.length - 1];
    const ref = [...list].reverse().find((x) => daysBetween(x.date + "T00:00:00Z", last.date + "T00:00:00Z") >= 7) ?? (list.length > 1 ? list[0] : null);
    let trend: number | null = null;
    if (ref && ref.price > 0) {
      const days = Math.max(1, daysBetween(ref.date + "T00:00:00Z", last.date + "T00:00:00Z"));
      trend = ((last.price - ref.price) / ref.price) * (30 / days) * 100;
    }
    out.set(pid, { productId: pid, priceKg: last.price, date: last.date, points: list.length, trendPctMonth: trend, prevPriceKg: ref?.price ?? null, direction: trend === null ? "unknown" : trend > 1 ? "up" : trend < -1 ? "down" : "flat" });
  }
  return out;
}

/* ----------------------------- profitability ----------------------------- */
const REV = sql`(case when ol.packaging_format_id is null then dl.kg else dl.units end) * ol.unit_price * o.fx_rate * (case when o.subtotal > 0 then o.total / o.subtotal else 1 end)`;

export interface LotProfit {
  lotId: string; lotNo: string; productId: string; productName: string; supplierName: string; acquisitionCost: number; storageCost: number; revenue: number; cogs: number; lossValue: number;
  realizedProfit: number; remainingKg: number; remainingValue: number; marketValue: number | null; potentialProfit: number | null; marginPct: number | null; status: string; receivedAt: string | null; acceptedKg: number;
}

export async function lotProfitability(tx: Tx, ctx: Ctx, f: Filters = {}): Promise<LotProfit[]> {
  const prod = uuidOrNull(f.productId), sup = uuidOrNull(f.supplierId);
  const base = await rows<{ lotId: string; lotNo: string; productId: string; productName: string; supplierName: string; cost: number; accepted: number; status: string; receivedAt: string | null }>(tx, sql`
    select l.id as "lotId", l.lot_no as "lotNo", l.product_id as "productId", p.name as "productName", s.name as "supplierName", l.total_cost_base::float8 as cost, l.accepted_kg::float8 as accepted, l.status, l.received_at as "receivedAt"
    from purchase_lots l join products p on p.id = l.product_id join suppliers s on s.id = l.supplier_id
    where l.tenant_id = ${ctx.tenantId} and l.status <> 'cancelled' ${prod ? sql`and l.product_id = ${prod}` : sql``} ${sup ? sql`and l.supplier_id = ${sup}` : sql``}
    order by l.created_at desc`);
  const rev = new Map((await rows<{ lotId: string; revenue: number; cogs: number }>(tx, sql`
    select dl.lot_id as "lotId", sum(${REV})::float8 as revenue, sum(dl.cogs_base)::float8 as cogs
    from delivery_lines dl join sales_order_lines ol on ol.id = dl.order_line_id join sales_orders o on o.id = ol.order_id join deliveries d on d.id = dl.delivery_id
    where dl.tenant_id = ${ctx.tenantId} and d.status = 'confirmed' ${dateOrNull(f.from) ? sql`and d.delivery_date >= ${dateOrNull(f.from)}` : sql``} ${dateOrNull(f.to) ? sql`and d.delivery_date <= ${dateOrNull(f.to)}` : sql``}
      ${uuidOrNull(f.customerId) ? sql`and o.customer_id = ${uuidOrNull(f.customerId)}` : sql``}
    group by dl.lot_id`)).map((x) => [x.lotId, x]));
  const loss = new Map((await rows<{ lotId: string; v: number }>(tx, sql`select lot_id as "lotId", sum(-value_base)::float8 as v from inventory_transactions where tenant_id = ${ctx.tenantId} and type in ('loss','damage') group by lot_id`)).map((x) => [x.lotId, x.v]));
  const procLoss = new Map((await rows<{ lotId: string; v: number }>(tx, sql`select lot_id as "lotId", sum(value_base)::float8 as v from processing_lines where tenant_id = ${ctx.tenantId} and direction in ('loss','damaged') group by lot_id`)).map((x) => [x.lotId, x.v]));
  const stock = new Map((await rows<{ lotId: string; kg: number; v: number }>(tx, sql`select lot_id as "lotId", sum(qty_kg)::float8 as kg, sum(value_base)::float8 as v from inventory_balances where tenant_id = ${ctx.tenantId} group by lot_id`)).map((x) => [x.lotId, x]));
  const storage = await storageCostByLot(tx, ctx);
  const prices = await marketPriceInfo(tx, ctx);
  return base.map((b) => {
    const rv = rev.get(b.lotId), st = stock.get(b.lotId), sc = storage.get(b.lotId) ?? 0;
    const revenue = rv?.revenue ?? 0, cogs = rv?.cogs ?? 0;
    const remainingKg = st?.kg ?? 0, remainingValue = st?.v ?? 0;
    const price = prices.get(b.productId);
    const marketValue = price && remainingKg > 0 ? remainingKg * price.priceKg : null;
    // realized = revenue − COGS (acquisition + processing + packaging that flowed to sold goods) − storage cost accrued to date, pro-rated to the sold share
    const soldShare = b.cost > 0 ? Math.min(1, cogs / b.cost) : 0;
    const realizedProfit = revenue - cogs - sc * soldShare;
    return {
      ...b, acquisitionCost: b.cost, storageCost: sc, revenue, cogs, lossValue: (loss.get(b.lotId) ?? 0) + (procLoss.get(b.lotId) ?? 0), realizedProfit,
      remainingKg, remainingValue, marketValue, potentialProfit: marketValue === null ? null : marketValue - remainingValue - sc * (1 - soldShare),
      marginPct: revenue > 0 ? (realizedProfit / revenue) * 100 : null, acceptedKg: b.accepted,
    };
  });
}

export async function productProfitability(tx: Tx, ctx: Ctx, f: Filters = {}) {
  const lots = await lotProfitability(tx, ctx, f);
  const m = new Map<string, { productId: string; name: string; revenue: number; cogs: number; storage: number; realized: number; remainingKg: number; remainingValue: number; potential: number; hasPotential: boolean; loss: number }>();
  for (const l of lots) {
    const x = m.get(l.productId) ?? { productId: l.productId, name: l.productName, revenue: 0, cogs: 0, storage: 0, realized: 0, remainingKg: 0, remainingValue: 0, potential: 0, hasPotential: false, loss: 0 };
    x.revenue += l.revenue; x.cogs += l.cogs; x.storage += l.storageCost; x.realized += l.realizedProfit; x.remainingKg += l.remainingKg; x.remainingValue += l.remainingValue; x.loss += l.lossValue;
    if (l.potentialProfit !== null) { x.potential += l.potentialProfit; x.hasPotential = true; }
    m.set(l.productId, x);
  }
  return [...m.values()].sort((a, b) => b.realized - a.realized);
}

/* ----------------------------- company level ----------------------------- */
export async function companySummary(tx: Tx, ctx: Ctx, f: Filters = {}) {
  const from = dateOrNull(f.from), to = dateOrNull(f.to), prod = uuidOrNull(f.productId), sup = uuidOrNull(f.supplierId), cust = uuidOrNull(f.customerId);
  const one = async <T>(q: ReturnType<typeof sql>) => (await rows<T>(tx, q))[0];
  const purchases = await one<{ total: number; outstanding: number }>(sql`select coalesce(sum(total_amount_base),0)::float8 as total, coalesce(sum(total_amount_base - paid_base),0)::float8 as outstanding
    from purchases where tenant_id = ${ctx.tenantId} and status <> 'cancelled' ${from ? sql`and purchase_date >= ${from}` : sql``} ${to ? sql`and purchase_date <= ${to}` : sql``} ${prod ? sql`and product_id = ${prod}` : sql``} ${sup ? sql`and supplier_id = ${sup}` : sql``}`);
  const sales = await one<{ revenue: number; cogs: number }>(sql`select coalesce(sum(${REV}),0)::float8 as revenue, coalesce(sum(dl.cogs_base),0)::float8 as cogs
    from delivery_lines dl join sales_order_lines ol on ol.id = dl.order_line_id join sales_orders o on o.id = ol.order_id join deliveries d on d.id = dl.delivery_id
    where dl.tenant_id = ${ctx.tenantId} and d.status = 'confirmed' ${from ? sql`and d.delivery_date >= ${from}` : sql``} ${to ? sql`and d.delivery_date <= ${to}` : sql``} ${prod ? sql`and dl.product_id = ${prod}` : sql``} ${cust ? sql`and o.customer_id = ${cust}` : sql``} ${sup ? sql`and dl.lot_id in (select id from purchase_lots where supplier_id = ${sup})` : sql``}`);
  const ar = await one<{ outstanding: number }>(sql`select coalesce(sum(total_base - paid_base),0)::float8 as outstanding from invoices where tenant_id = ${ctx.tenantId} and status <> 'void' ${cust ? sql`and customer_id = ${cust}` : sql``}`);
  const exp = await one<{ total: number }>(sql`select coalesce(sum(amount_base),0)::float8 as total from expenses where tenant_id = ${ctx.tenantId} ${from ? sql`and expense_date >= ${from}` : sql``} ${to ? sql`and expense_date <= ${to}` : sql``}`);
  const loss = await one<{ kg: number; v: number }>(sql`select coalesce(sum(-qty_kg),0)::float8 as kg, coalesce(sum(-value_base),0)::float8 as v from inventory_transactions where tenant_id = ${ctx.tenantId} and type in ('loss','damage') ${from ? sql`and created_at >= ${from}` : sql``} ${to ? sql`and created_at < (${to}::date + 1)` : sql``} ${prod ? sql`and product_id = ${prod}` : sql``}`);
  const ploss = await one<{ kg: number; v: number }>(sql`select coalesce(sum(pl.kg),0)::float8 as kg, coalesce(sum(pl.value_base),0)::float8 as v from processing_lines pl join processing_operations po on po.id = pl.operation_id where pl.tenant_id = ${ctx.tenantId} and pl.direction in ('loss','damaged') ${from ? sql`and po.processed_at >= ${from}` : sql``} ${to ? sql`and po.processed_at <= ${to}` : sql``} ${prod ? sql`and po.product_id = ${prod}` : sql``}`);
  const inv = await one<{ kg: number; v: number; crates: number }>(sql`select coalesce(sum(b.qty_kg),0)::float8 as kg, coalesce(sum(b.value_base),0)::float8 as v, 0 as crates
    from inventory_balances b left join cold_rooms cr on cr.id = b.cold_room_id where b.tenant_id = ${ctx.tenantId} ${prod ? sql`and b.product_id = ${prod}` : sql``} ${f.warehouseId && uuidOrNull(f.warehouseId) ? sql`and cr.warehouse_id = ${uuidOrNull(f.warehouseId)}` : sql``}`);
  const activeLots = await one<{ n: number }>(sql`select count(distinct lot_id)::int as n from inventory_balances where tenant_id = ${ctx.tenantId} and (qty_kg > 0.0005 or units > 0.0005)`);
  const gross = sales.revenue - sales.cogs;
  return {
    purchasesTotal: purchases.total, supplierOutstanding: purchases.outstanding, revenue: sales.revenue, cogs: sales.cogs, grossProfit: gross, customerOutstanding: ar.outstanding,
    operatingExpenses: exp.total, netOperatingResult: gross - exp.total, inventoryKg: inv.kg, inventoryValue: inv.v, activeLots: activeLots.n, lossKg: loss.kg + ploss.kg, lossValue: loss.v + ploss.v,
  };
}

export async function monthlySeries(tx: Tx, ctx: Ctx, f: Filters = {}, months = 12) {
  const prod = uuidOrNull(f.productId), sup = uuidOrNull(f.supplierId), cust = uuidOrNull(f.customerId);
  const from = dateOrNull(f.from) ?? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (months - 1), 1)).toISOString().slice(0, 10);
  const to = dateOrNull(f.to) ?? "9999-12-31";
  const pur = await rows<{ m: string; v: number }>(tx, sql`select to_char(purchase_date,'YYYY-MM') as m, sum(total_amount_base)::float8 as v from purchases where tenant_id = ${ctx.tenantId} and status <> 'cancelled' and purchase_date between ${from} and ${to} ${prod ? sql`and product_id = ${prod}` : sql``} ${sup ? sql`and supplier_id = ${sup}` : sql``} group by 1`);
  const sal = await rows<{ m: string; rev: number; cogs: number }>(tx, sql`select to_char(d.delivery_date,'YYYY-MM') as m, sum(${REV})::float8 as rev, sum(dl.cogs_base)::float8 as cogs
    from delivery_lines dl join sales_order_lines ol on ol.id = dl.order_line_id join sales_orders o on o.id = ol.order_id join deliveries d on d.id = dl.delivery_id
    where dl.tenant_id = ${ctx.tenantId} and d.status = 'confirmed' and d.delivery_date between ${from} and ${to} ${prod ? sql`and dl.product_id = ${prod}` : sql``} ${cust ? sql`and o.customer_id = ${cust}` : sql``} group by 1`);
  const exp = await rows<{ m: string; v: number }>(tx, sql`select to_char(expense_date,'YYYY-MM') as m, sum(amount_base)::float8 as v from expenses where tenant_id = ${ctx.tenantId} and expense_date between ${from} and ${to} group by 1`);
  const keys = new Set<string>();
  const start = new Date(from + "T00:00:00Z"); const endD = to === "9999-12-31" ? new Date() : new Date(to + "T00:00:00Z");
  for (let d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)); d <= endD; d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))) keys.add(d.toISOString().slice(0, 7));
  const P = new Map(pur.map((x) => [x.m, x.v])), S = new Map(sal.map((x) => [x.m, x])), E = new Map(exp.map((x) => [x.m, x.v]));
  return [...keys].sort().map((m) => {
    const s = S.get(m), purchases = P.get(m) ?? 0, revenue = s?.rev ?? 0, cogs = s?.cogs ?? 0, expenses = E.get(m) ?? 0;
    return { month: m, purchases: r2(purchases), revenue: r2(revenue), cogs: r2(cogs), expenses: r2(expenses), grossProfit: r2(revenue - cogs), net: r2(revenue - cogs - expenses) };
  });
}

export async function stockAging(tx: Tx, ctx: Ctx, f: Filters = {}) {
  const lots = await lotsInStock(tx, ctx, f);
  const buckets = [{ label: "0–15 d", max: 15 }, { label: "16–30 d", max: 30 }, { label: "31–60 d", max: 60 }, { label: "61–90 d", max: 90 }, { label: "90+ d", max: Infinity }];
  return buckets.map((b, i) => ({ bucket: b.label, kg: Math.round(lots.filter((l) => l.ageDays <= b.max && l.ageDays > (i ? buckets[i - 1].max : -1)).reduce((s, l) => s + l.qtyKg, 0)), value: r2(lots.filter((l) => l.ageDays <= b.max && l.ageDays > (i ? buckets[i - 1].max : -1)).reduce((s, l) => s + l.valueBase, 0)) }));
}

export async function coldRoomOccupancy(tx: Tx, ctx: Ctx, warehouseId?: string) {
  const wh = uuidOrNull(warehouseId);
  return rows<{ id: string; name: string; warehouseId: string; warehouse: string; capacityKg: number; usedKg: number; status: string; currentTemp: number | null; currentHumidity: number | null; tempMin: number | null; tempMax: number | null; humidityMin: number | null; humidityMax: number | null; crates: number }>(tx, sql`
    select cr.id, cr.name, cr.warehouse_id as "warehouseId", w.name as warehouse, cr.capacity_kg::float8 as "capacityKg", coalesce(sum(b.qty_kg),0)::float8 as "usedKg", cr.status,
      cr.current_temp::float8 as "currentTemp", cr.current_humidity::float8 as "currentHumidity", cr.temp_min::float8 as "tempMin", cr.temp_max::float8 as "tempMax", cr.humidity_min::float8 as "humidityMin", cr.humidity_max::float8 as "humidityMax",
      (select count(*)::int from crates c where c.cold_room_id = cr.id and c.status = 'occupied') as crates
    from cold_rooms cr join warehouses w on w.id = cr.warehouse_id left join inventory_balances b on b.cold_room_id = cr.id and b.qty_kg > 0
    where cr.tenant_id = ${ctx.tenantId} ${wh ? sql`and cr.warehouse_id = ${wh}` : sql``} group by cr.id, w.name order by w.name, cr.name`);
}

/* ----------------------------- recommendations ----------------------------- */
export interface Recommendation {
  lotId: string; lotNo: string; productName: string; productId: string; qtyKg: number; ageDays: number; daysToDeadline: number | null;
  costPerKg: number; storageCostPerKg: number; breakEvenPerKg: number; minPriceTargetMargin: number; marketPriceKg: number | null; marginPerKg: number | null;
  trendPctMonth: number | null; priceDate: string | null; priceConfidence: "none" | "low" | "medium";
  action: "sell_now" | "sell_soon" | "keep_storing" | "inspect" | "review"; priority: number; reasons: string[];
  storageEconomics: null | { horizonDays: number; netNowPerKg: number; netWaitPerKg: number; expectedPriceKg: number; deteriorationPct: number; extraStorageCostPerKg: number; basis: string };
  risk: "low" | "medium" | "high"; needsInspection: boolean; isEstimate: true;
}

export const INSPECTION_INTERVAL_DAYS = 14;

/** Pure decision logic so it can be unit-tested. All forecasts are estimates and flagged as such. */
export function evaluateLot(l: LotStockRow, storageAccrued: number, price: PriceInfo | undefined, opts: { horizonDays?: number; targetMarginPct?: number; storageRateKgDay: number; roomOutOfRange?: boolean } ): Recommendation {
  const horizon = opts.horizonDays ?? 30, targetMargin = opts.targetMarginPct ?? 10;
  const reasons: string[] = [];
  const costPerKg = l.qtyKg > 0 ? l.valueBase / l.qtyKg : l.costPerKgBase;
  const storagePerKg = l.qtyKg > 0 ? storageAccrued / l.qtyKg : 0;
  const breakEven = costPerKg + storagePerKg;
  const minTarget = breakEven * (1 + targetMargin / 100);
  const mp = price?.priceKg ?? null;
  const margin = mp === null ? null : mp - breakEven;
  const dl = l.daysToDeadline;
  const ageRatio = l.maxStorageDays ? l.ageDays / l.maxStorageDays : null;
  const lastCheck = l.lastInspectionAt ? daysBetween(l.lastInspectionAt) : l.ageDays;
  const needsInspection = lastCheck >= INSPECTION_INTERVAL_DAYS || !!opts.roomOutOfRange;
  let risk: Recommendation["risk"] = "low";
  if ((dl !== null && dl < 0) || (ageRatio !== null && ageRatio >= 1)) { risk = "high"; reasons.push("Recommended storage duration exceeded"); }
  else if ((dl !== null && dl <= 14) || (ageRatio !== null && ageRatio >= 0.8)) { risk = "medium"; reasons.push(dl !== null ? `Only ${dl} day(s) left before the storage deadline` : "Approaching maximum storage duration"); }
  if (opts.roomOutOfRange) { risk = risk === "low" ? "medium" : risk; reasons.push("Cold room reading is outside the product's recommended range"); }
  if (needsInspection) reasons.push(`No inspection for ${lastCheck} days`);
  if (margin !== null && margin < 0) { reasons.push(`Market price is below break-even (${margin.toFixed(2)}/kg)`); }

  // storage economics — estimate, never "wait just because price might rise"
  let econ: Recommendation["storageEconomics"] = null;
  const conf: Recommendation["priceConfidence"] = !price ? "none" : price.points >= 4 && price.trendPctMonth !== null ? "medium" : "low";
  if (mp !== null) {
    const trend = price!.points >= 2 && price!.trendPctMonth !== null ? Math.max(-30, Math.min(30, price!.trendPctMonth)) : 0; // capped; with <2 points we assume no change
    const expPrice = mp * (1 + (trend / 100) * (horizon / 30));
    const deterioration = (l.monthlyDeteriorationPct ?? 0) * (horizon / 30);
    const extraStorage = opts.storageRateKgDay * horizon;
    const netWait = expPrice * (1 - deterioration / 100) - extraStorage;
    econ = { horizonDays: horizon, netNowPerKg: mp, netWaitPerKg: netWait, expectedPriceKg: expPrice, deteriorationPct: deterioration, extraStorageCostPerKg: extraStorage, basis: price!.points >= 2 ? `trend ${trend.toFixed(1)}%/month from ${price!.points} recorded prices` : "single price point: no trend assumed" };
  }
  let action: Recommendation["action"] = "review";
  const worthWaiting = econ && econ.netWaitPerKg > econ.netNowPerKg * 1.03 && (dl === null || dl > horizon) && conf !== "low" && margin !== null && margin > 0;
  if (risk === "high") { action = "sell_now"; reasons.push("Sell or process immediately to limit losses"); }
  else if (dl !== null && dl <= 14) { action = "sell_soon"; }
  else if (mp !== null && margin !== null && margin > 0 && mp >= minTarget && !worthWaiting) { action = "sell_soon"; reasons.push(`Price covers cost + ${targetMargin}% target margin`); }
  else if (worthWaiting) { action = "keep_storing"; reasons.push(`Estimated net benefit of waiting ${horizon} d: +${(econ!.netWaitPerKg - econ!.netNowPerKg).toFixed(3)}/kg after deterioration and storage costs`); }
  else if (mp !== null && margin !== null && margin <= 0) { action = "keep_storing"; reasons.push("Selling now would realise a loss; wait only if the product can safely be stored"); if (risk !== "low") action = "review"; }
  if (needsInspection && action === "review") action = "inspect";
  const priority = (risk === "high" ? 100 : risk === "medium" ? 60 : 20) + (action === "sell_now" ? 30 : action === "sell_soon" ? 15 : 0) + (needsInspection ? 5 : 0) + Math.min(10, l.qtyKg / 1000);
  return { lotId: l.lotId, lotNo: l.lotNo, productName: l.productName, productId: l.productId, qtyKg: l.qtyKg, ageDays: l.ageDays, daysToDeadline: dl, costPerKg: r4(costPerKg), storageCostPerKg: r4(storagePerKg), breakEvenPerKg: r4(breakEven),
    minPriceTargetMargin: r4(minTarget), marketPriceKg: mp === null ? null : r4(mp), marginPerKg: margin === null ? null : r4(margin), trendPctMonth: price?.trendPctMonth ?? null, priceDate: price?.date ?? null, priceConfidence: conf,
    action, priority, reasons, storageEconomics: econ, risk, needsInspection, isEstimate: true };
}

export async function recommendations(tx: Tx, ctx: Ctx, f: Filters = {}): Promise<Recommendation[]> {
  const t = await getTenant(tx, ctx);
  const lots = await lotsInStock(tx, ctx, f); const storage = await storageCostByLot(tx, ctx); const prices = await marketPriceInfo(tx, ctx); const rooms = await coldRoomOccupancy(tx, ctx);
  const lotRooms = await rows<{ lotId: string; roomId: string }>(tx, sql`select distinct lot_id as "lotId", cold_room_id as "roomId" from inventory_balances where tenant_id = ${ctx.tenantId} and cold_room_id is not null and qty_kg > 0`);
  const roomBad = new Set(rooms.filter((r) => r.currentTemp !== null && ((r.tempMax !== null && r.currentTemp > r.tempMax + 0.001) || (r.tempMin !== null && r.currentTemp < r.tempMin - 0.001))).map((r) => r.id));
  const roomRate = new Map<string, number>();
  const rates = await rows<{ id: string; r: number | null }>(tx, sql`select id, storage_cost_kg_day::float8 as r from cold_rooms where tenant_id = ${ctx.tenantId}`);
  for (const x of rates) roomRate.set(x.id, x.r ?? t.defaultStorageCostKgDay);
  return lots.map((l) => {
    const rs = lotRooms.filter((x) => x.lotId === l.lotId).map((x) => x.roomId);
    const rate = rs.length ? Math.max(...rs.map((r) => roomRate.get(r) ?? t.defaultStorageCostKgDay)) : t.defaultStorageCostKgDay;
    return evaluateLot(l, storage.get(l.lotId) ?? 0, prices.get(l.productId), { storageRateKgDay: rate, roomOutOfRange: rs.some((r) => roomBad.has(r)) });
  }).sort((a, b) => b.priority - a.priority);
}

export { profitCalc } from "@/lib/profit";

export async function cashFlowSeries(tx: Tx, ctx: Ctx, f: Filters = {}, months = 12) {
  const from = dateOrNull(f.from) ?? new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (months - 1), 1)).toISOString().slice(0, 10);
  const to = dateOrNull(f.to) ?? "9999-12-31";
  const pay = await rows<{ m: string; inflow: number; outflow: number }>(tx, sql`select to_char(paid_at,'YYYY-MM') as m, coalesce(sum(case when direction='in' then amount_base end),0)::float8 as inflow, coalesce(sum(case when direction='out' then amount_base end),0)::float8 as outflow from payments where tenant_id = ${ctx.tenantId} and paid_at between ${from} and ${to} group by 1`);
  const exp = await rows<{ m: string; v: number }>(tx, sql`select to_char(expense_date,'YYYY-MM') as m, sum(amount_base)::float8 as v from expenses where tenant_id = ${ctx.tenantId} and paid and expense_date between ${from} and ${to} group by 1`);
  const keys = new Set([...pay.map((x) => x.m), ...exp.map((x) => x.m)]);
  const P = new Map(pay.map((x) => [x.m, x])), E = new Map(exp.map((x) => [x.m, x.v]));
  return [...keys].sort().map((m) => { const p = P.get(m); const out = (p?.outflow ?? 0) + (E.get(m) ?? 0); return { month: m, inflow: r2(p?.inflow ?? 0), outflow: r2(out), net: r2((p?.inflow ?? 0) - out) }; });
}

export async function lossesByProduct(tx: Tx, ctx: Ctx, f: Filters = {}) {
  const from = dateOrNull(f.from), to = dateOrNull(f.to), prod = uuidOrNull(f.productId);
  return rows<{ name: string; kg: number; value: number }>(tx, sql`
    select name, sum(kg)::float8 as kg, sum(value)::float8 as value from (
      select p.name, -t.qty_kg as kg, -t.value_base as value from inventory_transactions t join products p on p.id = t.product_id where t.tenant_id = ${ctx.tenantId} and t.type in ('loss','damage') ${from ? sql`and t.created_at >= ${from}::date` : sql``} ${to ? sql`and t.created_at < ${to}::date + 1` : sql``} ${prod ? sql`and t.product_id = ${prod}` : sql``}
      union all
      select p.name, pl.kg, pl.value_base from processing_lines pl join processing_operations po on po.id = pl.operation_id join products p on p.id = po.product_id where pl.tenant_id = ${ctx.tenantId} and pl.direction in ('loss','damaged') ${from ? sql`and po.processed_at >= ${from}` : sql``} ${to ? sql`and po.processed_at <= ${to}` : sql``} ${prod ? sql`and po.product_id = ${prod}` : sql``}
    ) x group by name order by kg desc limit 10`);
}
