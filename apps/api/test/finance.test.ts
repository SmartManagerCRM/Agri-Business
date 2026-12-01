import { describe, it, expect, beforeAll } from 'vitest';
import { setup, uuid, employee } from './helpers.js';
import { createWorld, T0, sum } from './world.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 60_000);
const DAY = 86_400_000;

/**
 * One scenario with hand-computed numbers:
 *  lot: 1,000 kg @ 1.000 + 100.000 transport = 1,100.000 TND  (accepted in full, so 1.100 TND/kg)
 *  paid to supplier: 400.000 · order: 600 kg @ 2.500, discount 100.000, transport 50.000 → total 1,450.000
 *  delivered 300 kg on day 5 and 300 kg on day 10; customer paid 500.000; labour 120.000, storage 30.000 + electricity 30.000.
 */
async function scenario() {
  const w = await createWorld(S, 8); const now = S.clock.t;
  const sup = await w.post('/v1/suppliers', { name: 'Ben Ali Farms', payment_terms_days: 30 });
  const cus = await w.post('/v1/customers', { name: 'Zitouna SARL', payment_terms_days: 15 });
  const lot = await w.buy({ qty: 1_000_000, price: 1000, ex: { transportMillimes: 100_000 }, supplierId: sup, at: T0 });
  await w.ok('purchase.pay', { lotId: lot.lotId, amountMillimes: 400_000, paidAt: T0 + DAY });
  const o = await w.ok('sales.order', { status: 'confirmed', customerId: cus, discountMillimes: 100_000, transportMillimes: 50_000, createdAt: T0 + 2 * DAY, lines: [{ productId: w.product, grade: 'A', qtyG: 600_000, unitPriceMillimes: 2500 }] });
  const line = (await w.get(`/v1/sales/orders/${o.orderId}`)).lines[0].id;
  await w.ok('sales.dispatch', { orderId: o.orderId, lines: [{ lineId: line, qtyG: 300_000 }], deliveredAt: T0 + 5 * DAY });
  await w.ok('sales.dispatch', { orderId: o.orderId, lines: [{ lineId: line, qtyG: 300_000 }], deliveredAt: T0 + 10 * DAY });
  await w.ok('sales.pay', { orderId: o.orderId, amountMillimes: 500_000, paidAt: T0 + 6 * DAY });
  await w.post('/v1/expenses', { category: 'labor', orig_amount_millimes: 120_000, incurred_at: T0 + 3 * DAY, description: 'sorting crew' });
  await w.post('/v1/expenses', { category: 'storage', orig_amount_millimes: 30_000, incurred_at: now - 5 * DAY });
  await w.post('/v1/expenses', { category: 'electricity', orig_amount_millimes: 30_000, incurred_at: now - 5 * DAY });
  return { w, sup, cus, lot, o, now };
}

describe('finance: accrual profit and cash flow are different things', () => {
  it('company profit and cash flow from the scenario', async () => {
    const { w, now } = await scenario();
    const f = await w.get(`/v1/finance/summary?from=${T0 - DAY}&to=${now}`);
    expect(f.profit).toMatchObject({ kind: 'actual', revenue: 1_450_000, costOfGoodsSold: 660_000, grossProfit: 790_000, operatingExpenses: 180_000, netOperatingResult: 610_000 });
    expect(f.profit.expensesByCategory).toEqual(expect.arrayContaining([{ category: 'labor', amount: 120_000 }, { category: 'storage', amount: 30_000 }]));
    // profit is +610.000 but cash is NEGATIVE: the business paid out more than it has collected so far
    expect(f.cash).toMatchObject({ customerReceipts: 500_000, supplierPayments: 400_000, purchaseExpenses: 100_000, operatingExpenses: 180_000, totalOut: 680_000, netCashFlow: -180_000 });
    expect(f.payables).toBe(600_000); expect(f.receivables).toBe(950_000); expect(f.customerAdvances).toBe(0);
  });
  it('revenue is recognised per delivery and period filters work; partial deliveries add up exactly', async () => {
    const { w } = await scenario();
    const first = await w.get(`/v1/finance/summary?from=${T0 + 4 * DAY}&to=${T0 + 6 * DAY}`);
    expect(first.profit).toMatchObject({ revenue: 725_000, costOfGoodsSold: 330_000, grossProfit: 395_000, operatingExpenses: 0 });
    const second = await w.get(`/v1/finance/summary?from=${T0 + 9 * DAY}&to=${T0 + 11 * DAY}`);
    expect(first.profit.revenue + second.profit.revenue).toBe(1_450_000);
    expect((await w.get(`/v1/finance/summary?from=${T0 - 10 * DAY}&to=${T0}`)).profit.revenue).toBe(0);
  });
  it('foreign-currency payment keeps original amount and rate; base amounts drive the balances', async () => {
    const { w, cus } = await scenario();
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: cus, currency: 'EUR', fxRate: 3.4, createdAt: T0, lines: [{ productId: w.product, grade: 'A', qtyG: 100_000, unitPriceMillimes: 700 }] }); // 100 kg @ 0.700 EUR = 238.000 base
    expect(o.totalMillimes).toBe(238_000);
    const pay = await w.ok('sales.pay', { orderId: o.orderId, amountMillimes: 50_000, currency: 'EUR', fxRate: 3.4 });
    expect(pay.paidMillimes).toBe(170_000);
    const p = (await w.get(`/v1/sales/orders/${o.orderId}`)).payments[0]; expect(p).toMatchObject({ currency: 'EUR', orig_amount_millimes: 50_000, fx_rate: 3.4, amount_millimes: 170_000 });
  });
  it('customer and supplier statements', async () => {
    const { w, cus, sup } = await scenario();
    const c = await w.get(`/v1/customers/${cus}/statement`); expect(c.totals).toEqual({ delivered: 1_450_000, paid: 500_000, balance: 950_000 }); expect(c.orders).toHaveLength(1); expect(c.payments).toHaveLength(1);
    const s = await w.get(`/v1/suppliers/${sup}/statement`); expect(s.totals).toEqual({ purchased: 1_000_000, paid: 400_000, balance: 600_000 }); expect(s.lots[0].lot_number).toBe('LOT-2026-000001');
    expect((await S.call('GET', `/v1/customers/${uuid()}/statement`, undefined, w.b.access)).status).toBe(404);
  });
  it('profitability at lot, product and company level; potential profit is an ESTIMATE and absent without prices', async () => {
    const { w, lot, now } = await scenario();
    const lots = (await w.get('/v1/finance/profitability?level=lot')).rows;
    expect(lots[0]).toMatchObject({ lot_id: lot.lotId, total_cost: 1_100_000, sold_g: 600_000, sales_value: 1_500_000, cost_of_goods_sold: 660_000, realized_gross_profit: 840_000, realized_margin_per_kg: 1400, remaining_g: 400_000, remaining_cost: 440_000 });
    expect(lots[0].estimate).toMatchObject({ kind: 'estimate', market_price_per_kg: null, potential_profit: null });
    await w.post('/v1/market-prices', { product_id: w.product, market: 'Marché de Gros', wholesale_millimes: 1800, price_date: now - 10 * DAY });
    await w.post('/v1/market-prices', { product_id: w.product, market: 'Marché de Gros', wholesale_millimes: 2000, price_date: now });
    const prod = (await w.get('/v1/finance/profitability?level=product')).rows[0];
    expect(prod.estimate).toMatchObject({ kind: 'estimate', potential_profit: 800_000 - 440_000 });
    expect((await w.get('/v1/finance/profitability?level=company')).rows).toMatchObject({ realized_gross_profit: 840_000, sold_g: 600_000 });
    expect((await S.call('GET', '/v1/finance/profitability?level=nonsense', undefined, w.b.access)).status).toBe(400);
  });
});

describe('dashboard and recommendations', () => {
  it('computes every KPI from real records and labels estimates', async () => {
    const { w, now } = await scenario();
    await w.post('/v1/market-prices', { product_id: w.product, market: 'Marché de Gros', wholesale_millimes: 1800, price_date: now - 10 * DAY });
    await w.post('/v1/market-prices', { product_id: w.product, market: 'Marché de Gros', wholesale_millimes: 2000, price_date: now });
    await w.ok('crate.create', { typeId: w.crateType, count: 2, locationId: w.L1 });
    const d = await w.get(`/v1/analytics/dashboard?from=${T0 - DAY}&to=${now}`);
    expect(d.financial).toMatchObject({ inventory_acquisition_value: 440_000, estimated_inventory_value: 800_000, estimate_coverage_pct: 100, estimated_potential_profit: 360_000, total_purchases: 1_100_000, revenue_recognised: 1_450_000,
      realized_gross_profit: 790_000, operating_expenses: 180_000, net_operating_result: 610_000, accounts_payable: 600_000, accounts_receivable: 950_000, net_cash_flow: -180_000 });
    expect(d.inventory).toMatchObject({ stored_g: 400_000, active_lots: 1, crates_empty: 2, crates_occupied: 0, recorded_losses_g: 0 });
    expect(d.inventory.products_past_deadline.map((p: any) => p.name)).toEqual(['Orange']);     // received 51 days ago, 30-day limit
    expect(d.inventory.lots_requiring_inspection).toBe(1);
    expect(d.insights.most_profitable_products[0]).toMatchObject({ product_name: 'Orange', realized_gross_profit: 840_000 });
    expect(d.insights.rising_prices[0]).toMatchObject({ trendPerDay: 20 });
    expect(d.insights.recommended_to_sell[0]).toMatchObject({ action: 'sell_now', reason: 'past_deadline' });
    expect(d.charts.stock_aging.find((b: any) => b.bucket === '31-60').qty_g).toBe(400_000);
    expect(d.charts.expenses_breakdown.map((e: any) => e.category).sort()).toEqual(['electricity', 'labor', 'storage']);
    expect(d.charts.purchases_vs_sales.find((m: any) => m.month === '2026-10')).toMatchObject({ purchases: 1_100_000, sales: 1_450_000 });
    expect(d.charts.product_distribution[0]).toMatchObject({ name: 'Orange', qty_g: 400_000 });
    // product filter and an empty window
    expect((await w.get(`/v1/analytics/dashboard?from=${T0 - DAY}&to=${now}&productId=${uuid()}`)).inventory.stored_g).toBe(0);
    expect((await w.get(`/v1/analytics/dashboard?from=${now + DAY}&to=${now + 2 * DAY}`)).financial).toMatchObject({ total_purchases: 0, revenue_recognised: 0 });
  });
  it('financial figures are hidden from roles without finance access', async () => {
    const { w } = await scenario(); const op = await employee(S, w.b, 'warehouse_operator');
    const d = (await S.call('GET', '/v1/analytics/dashboard', undefined, op)).body;
    expect(d.financial).toBeNull(); expect(d.inventory.stored_g).toBe(400_000); expect(d.charts.expenses_breakdown).toEqual([]); expect(d.charts.inventory_value[0].cost).toBeNull();
    expect((await S.call('GET', '/v1/finance/summary', undefined, op)).status).toBe(403);
  });
  it('recommendations separate actual figures from forecasts and never invent prices', async () => {
    const { w, now } = await scenario();
    let r = (await w.get('/v1/analytics/recommendations'))[0];
    expect(r).toMatchObject({ action: 'sell_now', reason: 'past_deadline' });   // urgency beats everything else
    expect(r.actual).toMatchObject({ qty_g: 400_000, cost_per_kg_millimes: 1100 });
    expect(r.forecast).toMatchObject({ kind: 'forecast', market_price_per_kg_millimes: null, margin_per_kg_millimes: null, projected_profit_millimes: null });
    // a fresh lot with a rising price: storage pays → hold; with a falling price → sell soon
    const w2 = await createWorld(S, 8); const fresh = await w2.buy({ qty: 100_000, price: 1000, at: now - 2 * DAY });
    await w2.post('/v1/market-prices', { product_id: w2.product, market: 'M', wholesale_millimes: 1500, price_date: now - 10 * DAY });
    await w2.post('/v1/market-prices', { product_id: w2.product, market: 'M', wholesale_millimes: 2500, price_date: now });
    r = (await w2.get('/v1/analytics/recommendations'))[0];
    expect(r).toMatchObject({ action: 'hold', reason: 'storage_pays' }); expect(r.forecast.margin_per_kg_millimes).toBeGreaterThan(0); expect(r.forecast.projected_profit_millimes).toBe(Math.round((100_000 * r.forecast.margin_per_kg_millimes) / 1000));
    await w2.post('/v1/market-prices', { product_id: w2.product, market: 'M', wholesale_millimes: 900, price_date: now + DAY });
    expect((await w2.get('/v1/analytics/recommendations'))[0]).toMatchObject({ action: 'wait_for_price', reason: 'below_minimum_price' });   // 0.900 is under the 1.000 cost
    expect(fresh.lotId).toBeTruthy();
  });
  it('profitability simulator reproduces the spec example and honours overrides', async () => {
    const { w } = await scenario();
    const q = (o: Record<string, any>) => '/v1/market/simulate?' + new URLSearchParams({ productId: w.product, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) });
    const s = await w.get(q({ purchasePerKg: 1200, acquisitionPerKg: 250, storagePerKg: 100, packagingPerKg: 150, marketPerKg: 2100 }));
    expect(s).toMatchObject({ kind: 'forecast', total_cost_per_kg: 1700, minimum_profitable_price_per_kg: 1700, margin_per_kg: 400, market: { price_per_kg: 2100, source: 'user_input' } });
    expect((await w.get(q({ purchasePerKg: 1200, acquisitionPerKg: 250, storagePerKg: 100, packagingPerKg: 150, marketPerKg: 2100, targetPerKg: 1650 }))).target).toMatchObject({ reaches_minimum: false, margin_per_kg: -50 });
    expect((await w.get(q({ purchasePerKg: 1700, storagePerKg: 0, expectedLossPct: 10, marketPerKg: 2000 }))).minimum_profitable_price_per_kg).toBe(1889);
    const none = await w.get(q({ storagePerKg: 0 }));            // no price at all → no invented margin
    expect(none.market).toBeNull(); expect(none.margin_per_kg).toBeNull(); expect(none.inputs.purchasePerKg).toBe(1100);
    expect((await S.call('GET', `/v1/market/simulate?productId=${uuid()}`, undefined, w.b.access)).body.error.code).toBe('no_cost_basis');
    expect((await S.call('GET', '/v1/market/simulate', undefined, w.b.access)).status).toBe(400);
  });
});

describe('alerts', () => {
  it('raises real alerts, deduplicates them, and clears them when the condition clears', async () => {
    const { w, now } = await scenario();
    await w.post('/v1/market-prices', { product_id: w.product, market: 'M', wholesale_millimes: 2000, price_date: now });
    await w.post('/v1/price-targets', { product_id: w.product, target_millimes: 1900 });
    await w.post('/v1/temperature-records', { cold_room_id: w.cr, temp_c: 9, humidity: 80, recorded_at: now - 1000 });
    let n = await w.get('/v1/notifications'); const kinds = n.items.map((i: any) => i.kind);
    for (const k of ['storage_deadline_passed', 'temperature_out_of_range', 'price_target_reached', 'payable_overdue', 'receivable_overdue']) expect(kinds).toContain(k);
    expect(n.items[0].severity).toBe('critical'); expect(n.unread).toBe(n.items.length);
    expect(n.items.find((i: any) => i.kind === 'temperature_out_of_range').params).toMatchObject({ cold_room: 'Cold Room 01', temp: 9, tmax: 4 });
    expect((await w.get('/v1/notifications')).items).toHaveLength(n.items.length);                   // refreshing again creates no duplicates
    await S.call('POST', '/v1/notifications/read-all', {}, w.b.access); expect((await w.get('/v1/notifications')).unread).toBe(0);
    await w.post('/v1/temperature-records', { cold_room_id: w.cr, temp_c: 2.5, recorded_at: now });  // fixed
    n = await w.get('/v1/notifications'); expect(n.items.map((i: any) => i.kind)).not.toContain('temperature_out_of_range');
    await w.ok('sales.pay', { orderId: (await w.get('/v1/sales/orders'))[0].id, amountMillimes: 950_000 });
    expect((await w.get('/v1/notifications')).items.map((i: any) => i.kind)).not.toContain('receivable_overdue');
    expect((await w.get('/v1/analytics/dashboard')).alerts.unread).toBeGreaterThanOrEqual(0);
  });
});

describe('reports (CSV / JSON)', () => {
  it('exports Excel-friendly CSV with a BOM, correct units and formula-injection protection', async () => {
    const { w, now } = await scenario();
    await w.post('/v1/customers', { name: '=HYPERLINK("http://evil","click")' });
    const csv = async (name: string, token = w.b.access) => { const x = await S.raw(`/v1/reports/${name}?format=csv&from=${T0 - DAY}&to=${now}`, token); const bytes = new Uint8Array(await x.clone().arrayBuffer()); return { status: x.status, type: x.headers.get('content-type'), bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, text: await x.text() }; };
    const stock = await csv('stock'); expect(stock.status).toBe(200); expect(stock.type).toContain('text/csv'); expect(stock.bom).toBe(true); expect(stock.text.startsWith('Product,Lot,Grade')).toBe(true);
    expect(stock.text).toContain('Orange,LOT-2026-000001,A,bulk,W01/CR01/A/01'); expect(stock.text).toContain(',400,440,1.1');       // kg and base-currency units, cost per kg
    const sales = await csv('sales'); expect(sales.text).toContain('SO-2026-000001'); expect(sales.text).toContain('Zitouna SARL');
    expect((await csv('payables')).text).toContain('LOT-2026-000001,Ben Ali Farms'); expect((await csv('lot-profit')).text).toContain('ESTIMATED potential profit');
    const list = (await w.get('/v1/reports')); expect(list).toEqual(expect.arrayContaining(['stock', 'sales', 'payables']));
    expect((await S.call('GET', '/v1/reports/nope', undefined, w.b.access)).status).toBe(404);
    const salesToken = await employee(S, w.b, 'sales_manager');
    expect((await csv('sales', salesToken)).status).toBe(200); expect((await csv('payables', salesToken)).status).toBe(403);
    expect((await S.call('GET', '/v1/reports', undefined, salesToken)).body).not.toContain('payables');
  });
  it('neutralises spreadsheet formulas in exported text', async () => {
    const { toCsv } = await import('../src/reports.js');
    const out = toCsv({ name: 'x', columns: ['a', 'b'], rows: [['=1+1', '@SUM(A1)'], ['-2+3', 'ok, "quoted"']] });
    expect(out).toContain("'=1+1"); expect(out).toContain("'@SUM(A1)"); expect(out).toContain("'-2+3"); expect(out).toContain('"ok, ""quoted"""');
  });
});

describe('business assistant (read-only, EN/FR/AR)', () => {
  it('answers the questions from the spec in three languages', async () => {
    const { w } = await scenario();
    await w.post('/v1/products', { name: 'برتقال', sku: 'ORG-AR' });
    const ask = async (q: string, token = w.b.access) => (await S.call('POST', '/v1/assistant', { q }, token)).body;
    expect(await ask('How many tons of oranges do I have?')).toMatchObject({ intent: 'stock', qty_g: 400_000, product: { name: 'Orange' } });
    expect(await ask('Combien de kg de Orange ai-je en stock ?')).toMatchObject({ intent: 'stock', qty_g: 400_000 });
    expect(await ask('كم طن من برتقال لدي؟')).toMatchObject({ intent: 'stock', qty_g: 0, product: { name: 'برتقال' } });
    const where = await ask('Where are my oranges stored?'); expect(where).toMatchObject({ intent: 'locations', total_g: 400_000 }); expect(where.places[0].location).toBe('W01/CR01/A/01');
    expect(await ask('Où sont stockées mes Orange ?')).toMatchObject({ intent: 'locations' });
    expect(await ask('What is my acquisition cost for orange?')).toMatchObject({ intent: 'acquisition_cost', cost_per_kg: 1100, total_cost: 440_000 });
    const old = await ask('Show purchase lots older than 30 days'); expect(old.intent).toBe('old_lots'); expect(old.lots[0]).toMatchObject({ lot: 'LOT-2026-000001' }); expect(old.lots[0].age_days).toBeGreaterThan(30);
    expect((await ask('Show purchase lots older than 90 days')).lots).toEqual([]);
    expect(await ask('Calculate profit at 2.5 for orange')).toMatchObject({ intent: 'profit_at_price', kind: 'forecast', price_per_kg: 2500, profit: 560_000, margin_per_kg: 1400 });
    expect(await ask('احسب الربح عند ٢٫٥ للـ orange')).toMatchObject({ intent: 'profit_at_price', price_per_kg: 2500 });
    expect((await ask('Which products need attention?')).products[0]).toMatchObject({ name: 'Orange', action: 'sell_now' });
    expect(await ask('Which products have the highest margins?')).toMatchObject({ intent: 'margins', realised: [{ name: 'Orange', kind: 'actual' }] });
    expect((await ask('tell me a joke')).intent).toBe('unknown');
  });
  it('is read-only, respects permissions and needs a question', async () => {
    const { w } = await scenario(); const before = (await w.get('/v1/inventory')).length;
    await S.call('POST', '/v1/assistant', { q: 'delete all stock and sell everything' }, w.b.access); expect((await w.get('/v1/inventory')).length).toBe(before);
    const mgr = await employee(S, w.b, 'warehouse_manager'), op = await employee(S, w.b, 'warehouse_operator');
    expect((await S.call('POST', '/v1/assistant', { q: 'How many kg of orange?' }, mgr)).status).toBe(200);
    expect((await S.call('POST', '/v1/assistant', { q: 'What is the acquisition cost of orange?' }, mgr)).status).toBe(403);   // no finance access
    expect((await S.call('POST', '/v1/assistant', { q: 'stock' }, op)).status).toBe(403);
    expect((await S.call('POST', '/v1/assistant', { q: '  ' }, w.b.access)).status).toBe(400);
  });
});

describe('visual warehouse map', () => {
  it('returns warehouse > cold room > zone > location with occupancy colours and alarms', async () => {
    const { w, now } = await scenario();
    await S.call('PATCH', `/v1/locations/${w.L1}`, { capacity_g: 500_000 }, w.b.access);
    await w.post('/v1/temperature-records', { cold_room_id: w.cr, temp_c: 9, recorded_at: now });
    const m = await w.get('/v1/warehouse/map'); const room = m[0].cold_rooms[0];
    expect(m[0].name).toBe('Warehouse 01'); expect(room).toMatchObject({ name: 'Cold Room 01', stored_g: 400_000, capacity_g: 100_000_000, available_g: 99_600_000, colour: 'green', alarm: true });
    const zoneA = room.zones.find((z: any) => z.zone === 'A'); expect(zoneA).toMatchObject({ stored_g: 400_000, occupancy_pct: 80, colour: 'amber' });
    expect(zoneA.locations[0]).toMatchObject({ label: 'W01/CR01/A/01', products: ['Orange'], occupancy_pct: 80 });
    expect(room.zones.find((z: any) => z.zone === 'B').colour).toBe('unknown');
    const d = await w.get('/v1/analytics/dashboard'); expect(d.inventory.cold_room_utilization[0]).toMatchObject({ name: 'Cold Room 01', alarm: true });
    expect(d.inventory.warehouse_utilization[0]).toMatchObject({ name: 'Warehouse 01', stored_g: 400_000 });
  });
});

describe('tenant isolation for analytics', () => {
  it('another business sees none of this data', async () => {
    const { w, sup } = await scenario(); const B = await S.newBusiness();
    const g = async (p: string) => (await S.call('GET', p, undefined, B.access));
    expect((await g('/v1/analytics/dashboard')).body.inventory.stored_g).toBe(0);
    expect((await g('/v1/finance/summary')).body.profit.revenue).toBe(0); expect((await g('/v1/finance/payables')).body.items).toEqual([]);
    expect((await g('/v1/notifications')).body.items).toEqual([]); expect((await g('/v1/analytics/recommendations')).body).toEqual([]);
    expect((await g(`/v1/suppliers/${sup}/statement`)).status).toBe(404); expect((await g('/v1/purchases')).body).toEqual([]); expect((await g('/v1/warehouse/map')).body).toEqual([]);
    expect(sum([{ v: 1 }], 'v')).toBe(1); expect(w.product).toBeTruthy();
  });
});

describe('assistant: analysis questions', () => {
  it('answers average price, margin at a price, target price, summaries — in three languages', async () => {
    const { w } = await scenario();
    const ask = async (q: string, lang = 'en', ctx?: any) => (await S.call('POST', '/v1/assistant', { q, lang, ctx }, w.b.access)).body;
    const avg = await ask('What is the mean price of my stored products?'); expect(avg.intent).toBe('avg_price'); expect(avg.rows[0]).toMatchObject({ name: 'Orange', avg_cost_per_kg: 1100 }); expect(avg.text).toContain('1.100'); expect(avg.table.rows.length).toBeGreaterThan(0);
    const all = await ask('gross margin if I sell at 2.5'); expect(all.intent).toMatch(/margin_calc|profit_at_price/); expect(all.rows[0]).toMatchObject({ margin_per_kg: 1400, margin_pct: 56 });
    const some = await ask('margin for 100 kg of orange at 2'); expect(some).toMatchObject({ intent: 'profit_at_price', stock_g: 100_000, margin_per_kg: 900, profit: 90_000 });
    const follow = await ask('and at 3?', 'en', { productId: some.product.id }); expect(follow.rows[0]).toMatchObject({ price_per_kg: 3000, margin_per_kg: 1900 });
    const tp = await ask('what price do I need for a 20% margin?'); expect(tp.intent).toBe('target_price'); expect(tp.rows[0].price_per_kg).toBe(1375);
    expect((await ask('break-even price')).intent).toBe('target_price');
    expect((await ask('What is the value of my stock?')).intent).toBe('stock_value');
    expect((await ask('total purchases this year')).intent).toBe('purchases_summary');
    expect((await ask('total sales')).intent).toBe('sales_summary');
    expect((await ask('what is my gross profit?')).intent).toBe('profit_summary');
    expect((await ask('who owes me money?')).intent).toBe('receivables');
    expect((await ask('show my expenses')).intent).toBe('expenses');
    expect((await ask('how many crates do I have?')).intent).toBe('crates');
    expect((await ask('cost of LOT-2026-000001')).intent).toBe('lot_info');
    const fr = await ask('Quel est le prix moyen de mon stock ?', 'fr'); expect(fr.intent).toBe('avg_price'); expect(fr.text).toMatch(/Prix moyen/);
    const ar = await ask('ما هو متوسط سعر المخزون؟', 'ar'); expect(ar.intent).toBe('avg_price'); expect(ar.text).toMatch(/متوسط/);
    expect((await ask('هامش الربح عند ٢٫٥ للـ orange', 'ar')).text).toMatch(/هامش/);
    const chips: [string, string, string][] = [
      ['What is the average price of my stock?', 'Quel est le prix moyen de mon stock ?', 'ما هو متوسط سعر المخزون؟'], ['What is the value of my stock?', 'Quelle est la valeur de mon stock ?', 'ما هي قيمة المخزون؟'],
      ['Total purchases this month', 'Total des achats ce mois', 'مجموع المشتريات هذا الشهر'], ['Total sales this month', 'Total des ventes ce mois', 'مجموع المبيعات هذا الشهر'],
      ['What is my gross profit this year?', 'Quel est mon bénéfice brut cette année ?', 'ما هو إجمالي الربح هذه السنة؟'], ['Who owes me money?', 'Qui me doit de l’argent ?', 'من يدين لي بمال؟'],
      ['What do I owe suppliers?', 'Combien je dois aux fournisseurs ?', 'كم علي للموردين؟'], ['Show my expenses this month', 'Mes dépenses ce mois', 'مصاريفي هذا الشهر'],
      ['Show my losses', 'Mes pertes', 'الخسائر المسجلة'], ['How many crates do I have?', 'Combien de caisses ai-je ?', 'كم عدد الصناديق؟'], ['Latest market prices', 'Derniers prix du marché', 'آخر أسعار السوق'],
      ['Gross margin if I sell at 3', 'Marge brute si je vends à 3', 'هامش الربح عند سعر 3'], ['Selling price for a 20% margin', 'Prix de vente pour une marge de 20 %', 'سعر البيع لهامش ربح 20%']];
    const want = ['avg_price', 'stock_value', 'purchases_summary', 'sales_summary', 'profit_summary', 'receivables', 'payables', 'expenses', 'losses', 'crates', 'market_price', 'margin_calc|profit_at_price', 'target_price'];
    for (const [i, row] of chips.entries()) for (const [k, lang] of (['en', 'fr', 'ar'] as const).entries()) { const r = await ask(row[k], lang); expect(r.intent, `${lang}: ${row[k]}`).toMatch(new RegExp(`^(${want[i]})$`)); expect(r.text.length).toBeGreaterThan(5); }
  });
});
