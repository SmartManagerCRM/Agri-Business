import { describe, it, expect, beforeAll } from 'vitest';
import { setup, uuid, employee } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 60_000);

let seq = 0;
const mkop = (kind: string, payload: any, opId = uuid()) => ({ opId, deviceId: 'x', seq: ++seq, kind, createdAt: 1, payload });
const T0 = Date.UTC(2026, 9, 1);

/** A fully set-up business: product, supplier, customer, warehouse > cold room > two locations. */
async function world(maxDevices = 5) {
  const b = await S.newBusiness({ maxDevices });
  const get = async (path: string) => (await S.call('GET', path, undefined, b.access)).body;
  const post = async (path: string, body: any) => { const r = await S.call('POST', path, body, b.access); if (r.status >= 300) throw new Error(path + ' ' + JSON.stringify(r.body)); return r.body.id as string; };
  const product = await post('/v1/products', { name: 'Orange', sku: 'ORG', max_storage_days: 30, maxStorageDays: 30 });
  const supplier = await post('/v1/suppliers', { name: 'Ben Ali Farms' });
  const customer = await post('/v1/customers', { name: 'Zitouna SARL' });
  const wh = await post('/v1/warehouses', { name: 'Warehouse 01' });
  const cr = await post('/v1/cold-rooms', { warehouse_id: wh, name: 'Cold Room 01', capacity_g: 100_000_000, temp_min_c: 0, temp_max_c: 4 });
  const L1 = await post('/v1/locations', { warehouse_id: wh, cold_room_id: cr, zone: 'A', rack: '01', label: 'W01/CR01/A/01' });
  const L2 = await post('/v1/locations', { warehouse_id: wh, cold_room_id: cr, zone: 'B', rack: '01', label: 'W01/CR01/B/01' });
  const crateType = (await get('/v1/crate-types'))[0].id as string;
  const fmt5 = (await get('/v1/pack-formats')).find((f: any) => f.net_g === 5000).id as string;
  const run = async (kind: string, payload: any, token = b.access) => { const r = await S.call('POST', '/v1/sync/push', { ops: [mkop(kind, payload)] }, token); expect(r.status).toBe(200); return r.body.results[0]; };
  const ok = async (kind: string, payload: any, token = b.access) => { const r = await run(kind, payload, token); if (r.status !== 'confirmed') throw new Error(`${kind} -> ${JSON.stringify(r)}`); return r; };
  /** buy + fully accept a lot into L1 */
  const buy = async (o: { qty: number; price: number; ex?: any; at?: number; loc?: string; grade?: string; supplierId?: string; accept?: number }) => {
    const lotId = uuid();
    const p = await ok('purchase.create', { lotId, productId: product, supplierId: o.supplierId, grossQtyG: o.qty, unitPriceMillimes: o.price, purchasedAt: o.at ?? T0, ...(o.ex ?? {}) });
    const accepted = o.accept ?? o.qty;
    const r = await ok('reception.record', { lotId, receivedG: o.qty, acceptedG: accepted, rejectedG: o.qty - accepted, grade: o.grade ?? 'A', locationId: o.loc ?? L1, inspectedAt: o.at ?? T0 });
    return { lotId, lotNumber: p.lotNumber as string, reception: r, purchase: p };
  };
  const inv = async (q = '') => (await get('/v1/inventory' + q)) as any[];
  const recon = async () => (await get('/v1/inventory/reconcile')).ok as boolean;
  return { b, get, post, product, supplier, customer, wh, cr, L1, L2, crateType, fmt5, run, ok, buy, inv, recon };
}
const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + r[k], 0);

describe('purchase → reception: landed cost', () => {
  it('spreads rejected/damaged cost onto accepted stock (spec example numbers)', async () => {
    const w = await world();
    // 1000 kg @ 1.200 TND, transport 150 + loading 40 + unloading 40 + commission 20 → total 1,450.000 TND
    const lotId = uuid();
    const p = await w.ok('purchase.create', { lotId, productId: w.product, supplierId: w.supplier, grossQtyG: 1_000_000, unitPriceMillimes: 1200, transportMillimes: 150_000, loadingMillimes: 40_000, unloadingMillimes: 40_000, commissionMillimes: 20_000, purchasedAt: T0 });
    expect(p.lotNumber).toBe('LOT-2026-000001'); expect(p.totalCostMillimes).toBe(1_450_000);
    const r = await w.ok('reception.record', { lotId, receivedG: 1_000_000, acceptedG: 950_000, rejectedG: 30_000, damagedG: 20_000, grade: 'A', locationId: w.L1, inspectedAt: T0, notes: 'good' });
    expect(r.costAllocatedMillimes).toBe(1_450_000); expect(r.costPerKgMillimes).toBe(1526);
    const stock = await w.inv(); expect(stock).toHaveLength(1);
    expect(stock[0]).toMatchObject({ qty_g: 950_000, cost_millimes: 1_450_000, lot_number: 'LOT-2026-000001', location_label: 'W01/CR01/A/01' });
    const lot = (await w.get('/v1/purchases'))[0];
    expect(lot).toMatchObject({ accepted_g: 950_000, rejected_g: 30_000, damaged_g: 20_000, total_cost_millimes: 1_450_000, net_cost_per_kg_millimes: 1526, payment_status: 'unpaid' });
    expect(await w.recon()).toBe(true);
  });
  it('partial deliveries allocate cost exactly, with no residue', async () => {
    const w = await world(); const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 1_000_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    const r1 = await w.ok('reception.record', { lotId, receivedG: 400_000, acceptedG: 400_000, grade: 'A', locationId: w.L1, inspectedAt: T0 });
    const r2 = await w.ok('reception.record', { lotId, receivedG: 600_000, acceptedG: 590_000, rejectedG: 10_000, grade: 'A', locationId: w.L1, inspectedAt: T0 + 1000 });
    expect(r1.costAllocatedMillimes).toBe(400_000); expect(r2.costAllocatedMillimes).toBe(600_000);
    expect(sum(await w.inv(), 'cost_millimes')).toBe(1_000_000);
    // a short delivery leaves the undelivered share unallocated (not invented onto the stock)
    const l2 = uuid(); await w.ok('purchase.create', { lotId: l2, productId: w.product, grossQtyG: 1_000_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    expect((await w.ok('reception.record', { lotId: l2, receivedG: 900_000, acceptedG: 900_000, grade: 'B', locationId: w.L1, inspectedAt: T0 })).costAllocatedMillimes).toBe(900_000);
  });
  it('validates mass balance, lot and location; failures leave no trace', async () => {
    const w = await world(); const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 100_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    expect((await w.run('reception.record', { lotId, receivedG: 100_000, acceptedG: 90_000, rejectedG: 5_000, locationId: w.L1 })).code).toBe('mass_balance');
    expect((await w.run('reception.record', { lotId: uuid(), receivedG: 1, acceptedG: 1, locationId: w.L1 })).code).toBe('unknown_lot');
    expect((await w.run('reception.record', { lotId, receivedG: 100_000, acceptedG: 100_000, locationId: uuid() })).code).toBe('invalid_reference');
    expect(await w.inv()).toHaveLength(0);
    expect((await w.get('/v1/purchases'))[0].received_g).toBe(0);
  });
  it('multi-currency purchases keep the original price and rate', async () => {
    const w = await world();
    const l = await w.ok('purchase.create', { lotId: uuid(), productId: w.product, grossQtyG: 1_000_000, unitPriceMillimes: 400, currency: 'EUR', fxRate: 3.3, purchasedAt: T0 });
    expect(l.goodsMillimes).toBe(1_320_000);
    const row = (await w.get('/v1/purchases'))[0];
    expect(row).toMatchObject({ currency: 'EUR', orig_unit_price_millimes: 400, unit_price_millimes: 1320, fx_rate: 3.3 });
    expect((await w.run('purchase.create', { lotId: uuid(), productId: w.product, grossQtyG: 1, unitPriceMillimes: 1, currency: 'XXX' })).code).toBe('invalid_currency');
  });
  it('supplier payments: partial, cumulative, never above the amount owed', async () => {
    const w = await world(); const { lotId } = await w.buy({ qty: 1_000_000, price: 1200, supplierId: w.supplier });
    expect((await w.ok('purchase.pay', { lotId, amountMillimes: 500_000, method: 'bank' })).outstandingMillimes).toBe(700_000);
    expect((await w.get('/v1/purchases'))[0].payment_status).toBe('partial');
    expect((await w.run('purchase.pay', { lotId, amountMillimes: 700_001 })).code).toBe('overpayment');
    await w.ok('purchase.pay', { lotId, amountMillimes: 700_000 });
    expect((await w.get('/v1/purchases'))[0]).toMatchObject({ payment_status: 'paid', outstanding_millimes: 0 });
    expect((await w.get(`/v1/purchases/${lotId}`)).payments).toHaveLength(2);
  });
});

describe('plastic crates', () => {
  it('codes, capacity, single-lot rule, load/unload/transfer keep stock, cost and crate in sync', async () => {
    const w = await world();
    const made = await w.ok('crate.create', { typeId: w.crateType, count: 3, locationId: w.L1 });
    expect(made.crates.map((c: any) => c.code)).toEqual(['CRATE-000001', 'CRATE-000002', 'CRATE-000003']);
    const [c1, c2, c3] = made.crates.map((c: any) => c.id);
    const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 60_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    // capacity (25 kg) is enforced and a failed reception changes nothing
    const bad = await w.run('reception.record', { lotId, receivedG: 60_000, acceptedG: 60_000, grade: 'A', locationId: w.L1, inspectedAt: T0, crates: [{ crateId: c1, qtyG: 26_000 }, { crateId: c2, qtyG: 25_000 }, { crateId: c3, qtyG: 9_000 }] });
    expect(bad.code).toBe('crate_capacity'); expect(await w.inv()).toHaveLength(0);
    await w.ok('reception.record', { lotId, receivedG: 60_000, acceptedG: 60_000, grade: 'A', locationId: w.L1, inspectedAt: T0, crates: [{ crateId: c1, qtyG: 25_000 }, { crateId: c2, qtyG: 25_000 }, { crateId: c3, qtyG: 10_000 }] });
    let crates = await w.get('/v1/crates'); expect(crates.map((c: any) => [c.status, c.net_g])).toEqual([['occupied', 25_000], ['occupied', 25_000], ['occupied', 10_000]]);
    expect(crates[0]).toMatchObject({ product_name: 'Orange', lot_number: expect.stringMatching(/^LOT-2026-/), location_label: 'W01/CR01/A/01' });
    expect(sum(await w.inv(), 'cost_millimes')).toBe(60_000); expect(await w.recon()).toBe(true);
    // a crate cannot be overfilled or mixed
    const other = await w.buy({ qty: 5_000, price: 2000 });
    expect((await w.run('crate.load', { crateId: c3, productId: w.product, lotId: other.lotId, qtyG: 1_000 })).code).toBe('crate_mixed');
    expect((await w.run('crate.load', { crateId: c1, productId: w.product, lotId: lotId, qtyG: 1 })).code).toBe('crate_capacity');
    // unload part → loose stock at the same location, crate shrinks
    await w.ok('crate.unload', { crateId: c3, qtyG: 4_000 });
    crates = await w.get('/v1/crates'); expect(crates[2].net_g).toBe(6_000);
    expect((await w.inv()).find((r: any) => !r.crate_id && r.lot_id === lotId)).toMatchObject({ qty_g: 4_000, cost_millimes: 4_000 });
    // transfer carries contents and cost to the new location
    await w.ok('crate.transfer', { crateId: c1, toLocationId: w.L2 });
    const moved = (await w.inv()).find((r: any) => r.crate_code === 'CRATE-000001');
    expect(moved).toMatchObject({ location_id: w.L2, qty_g: 25_000, cost_millimes: 25_000 });
    expect((await w.get('/v1/crates')).find((c: any) => c.code === 'CRATE-000001')).toMatchObject({ location_id: w.L2, net_g: 25_000, status: 'occupied' });
    // load loose stock back in from L1
    await w.ok('crate.load', { crateId: c3, productId: w.product, lotId, qtyG: 4_000 });
    expect((await w.get('/v1/crates')).find((c: any) => c.code === 'CRATE-000003').net_g).toBe(10_000);
    expect(await w.recon()).toBe(true);
    const mv = await w.get(`/v1/crates/${c1}/movements`); expect(mv.map((m: any) => m.kind)).toContain('transfer'); expect(mv.map((m: any) => m.kind)).toContain('load');
    expect((await w.get('/v1/crates/by-code/CRATE-000002')).id).toBe(c2);
  });
  it('status rules: occupied crates need unloading or an explicit write-off', async () => {
    const w = await world();
    const [{ id: c1 }] = (await w.ok('crate.create', { typeId: w.crateType, count: 1, locationId: w.L1 })).crates;
    const lotId = uuid(); await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 10_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    await w.ok('reception.record', { lotId, receivedG: 10_000, acceptedG: 10_000, locationId: w.L1, inspectedAt: T0, crates: [{ crateId: c1, qtyG: 10_000 }] });
    expect((await w.run('crate.status', { crateId: c1, status: 'damaged' })).code).toBe('crate_not_empty');
    expect((await w.run('crate.cleaned', { crateId: c1 })).code).toBe('crate_not_empty');
    await w.ok('crate.status', { crateId: c1, status: 'lost', writeOff: true, note: 'fell off truck' });
    expect(await w.inv()).toHaveLength(0);
    const ledger = await w.get('/v1/ledger'); expect(ledger.map((l: any) => l.type)).toContain('LOSS');
    expect((await w.get('/v1/crates'))[0]).toMatchObject({ status: 'lost', net_g: 0 });
    expect((await w.run('crate.load', { crateId: c1, productId: w.product, lotId, qtyG: 1 })).code).toMatch(/crate_unavailable|insufficient_stock/);
    expect(await w.recon()).toBe(true);
  });
});

describe('inventory operations', () => {
  it('transfers preserve lot, age and cost; adjustments need a reason; counts reconcile', async () => {
    const w = await world(); const { lotId } = await w.buy({ qty: 100_000, price: 1000 });
    await w.ok('stock.transfer', { productId: w.product, fromLocationId: w.L1, toLocationId: w.L2, qtyG: 40_000 });
    const rows = await w.inv(); expect(rows.map((r: any) => [r.location_id === w.L2 ? 'L2' : 'L1', r.qty_g, r.cost_millimes])).toEqual(expect.arrayContaining([['L1', 60_000, 60_000], ['L2', 40_000, 40_000]]));
    expect((await w.run('stock.transfer', { productId: w.product, fromLocationId: w.L1, toLocationId: w.L1, qtyG: 1 })).code).toBe('same_location');
    expect((await w.run('stock.transfer', { productId: w.product, fromLocationId: w.L1, toLocationId: w.L2, qtyG: 60_001 })).code).toBe('insufficient_stock');
    const key = rows.find((r: any) => r.location_id === w.L1).bucket_key;
    expect((await w.run('stock.adjust', { bucketKey: key, deltaG: -1000 })).code).toBe('reason_required');
    expect((await w.ok('stock.adjust', { bucketKey: key, deltaG: -1000, reason: 'spoiled, counted' })).costMillimes).toBe(-1000);
    expect((await w.ok('stock.count', { bucketKey: key, countedG: 61_000, reason: 'recount' })).deltaG).toBe(2000);
    expect(sum(await w.inv(), 'qty_g')).toBe(101_000);
    expect((await w.run('stock.count', { bucketKey: key, countedG: -1, reason: 'bad' })).code).toBe('invalid_qty');
    expect(await w.recon()).toBe(true); expect(lotId).toBeTruthy();
  });
  it('FEFO uses the recommended storage deadline, not arrival order', async () => {
    const w = await world();
    const a = await w.buy({ qty: 10_000, price: 1000, at: T0 });          // older, deadline T0+30d
    const b = await w.buy({ qty: 10_000, price: 1000, at: T0 + 10 * 86_400_000 });
    await S.call('PATCH', '/v1/settings', { allocation_strategy: 'FEFO' }, w.b.access);
    const rows = await w.inv(); const dl = (lot: string) => rows.find((r: any) => r.lot_id === lot).deadline;
    expect(dl(a.lotId)).toBeLessThan(dl(b.lotId));
    expect((await w.ok('stock.withdraw', { productId: w.product, qtyG: 5_000, type: 'LOSS' })).legs[0].lotId).toBe(a.lotId);
    expect((await w.ok('stock.withdraw', { productId: w.product, qtyG: 5_000, type: 'DAMAGE', strategy: 'FIFO' })).legs[0].lotId).toBe(a.lotId);
  });
});

describe('processing & packaging keep cost and lot traceability exact', () => {
  it('2,000 kg → 1,000 / 650 / 250 + 100 loss; each lot\'s cost stays on its own outputs', async () => {
    const w = await world();
    const x = await w.buy({ qty: 1_000_000, price: 1000, at: T0 }), y = await w.buy({ qty: 1_000_000, price: 1300, at: T0 + 1000 });
    const r = await w.ok('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 2_000_000 }], outputs: [{ grade: 'A', qtyG: 1_000_000, locationId: w.L1 }, { grade: 'B', qtyG: 650_000, locationId: w.L1 }, { grade: 'C', qtyG: 250_000, locationId: w.L2 }],
      lossG: 100_000, expenseMillimes: 100_000, employees: 'Sami, Karim', performedAt: T0 + 5000 });
    expect(r.opNo).toBe('PRC-2026-000001'); expect(r.lostCostMillimes).toBe(0);
    const rows = await w.inv();
    expect(sum(rows, 'qty_g')).toBe(1_900_000);
    expect(sum(rows, 'cost_millimes')).toBe(2_400_000);                                   // 1.0M + 1.3M + 0.1M expense, nothing lost
    const lotCost = (lot: string) => sum(rows.filter((q: any) => q.lot_id === lot), 'cost_millimes');
    expect(lotCost(x.lotId)).toBe(1_050_000); expect(lotCost(y.lotId)).toBe(1_350_000);   // expense shared by quantity, lot cost never mixed
    expect(rows.filter((q: any) => q.grade === 'A').reduce((s: number, q: any) => s + q.qty_g, 0)).toBe(1_000_000);
    expect(rows.every((q: any) => q.pack_format === 'bulk')).toBe(true);
    const hist = (await w.get('/v1/processing'))[0]; expect(hist).toMatchObject({ loss_g: 100_000, input_g: 2_000_000, employees: 'Sami, Karim' });
    expect((await w.get(`/v1/lots/${x.lotId}/trace`)).processing.length).toBeGreaterThan(1);
    expect(await w.recon()).toBe(true);
  });
  it('rejects unbalanced runs atomically', async () => {
    const w = await world(); await w.buy({ qty: 100_000, price: 1000 });
    const r = await w.run('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 100_000 }], outputs: [{ grade: 'A', qtyG: 90_000, locationId: w.L1 }], lossG: 5_000 });
    expect(r.code).toBe('mass_balance'); expect(sum(await w.inv(), 'qty_g')).toBe(100_000);
    expect((await w.run('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 200_000 }], outputs: [{ grade: 'A', qtyG: 200_000, locationId: w.L1 }] })).code).toBe('insufficient_stock');
    expect((await w.run('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 1 }], outputs: [{ grade: 'A', qtyG: 1, locationId: uuid() }] })).code).toBe('invalid_reference');
  });
  it('1,000 kg grade A → 200 × 5 kg cartons: separate finished-goods balance with full cost', async () => {
    const w = await world(); const lot = await w.buy({ qty: 1_000_000, price: 1700 });
    const r = await w.ok('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 200, materialCostMillimes: 60_000, laborMillimes: 40_000, processingMillimes: 20_000, performedAt: T0 + 9000 });
    expect(r).toMatchObject({ opNo: 'PKG-2026-000001', packs: 200, netG: 1_000_000, packFormat: '5000g', inputCostMillimes: 1_700_000, extraCostMillimes: 120_000, totalCostMillimes: 1_820_000, costPerKgMillimes: 1820, costPerPackMillimes: 9100 });
    const rows = await w.inv(); expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ pack_format: '5000g', qty_g: 1_000_000, cost_millimes: 1_820_000, lot_id: lot.lotId });
    // bulk withdrawals can never touch finished goods
    expect((await w.run('stock.withdraw', { productId: w.product, qtyG: 1, type: 'LOSS' })).code).toBe('insufficient_stock');
    expect((await w.run('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 1 })).code).toBe('insufficient_stock');
    expect((await w.get('/v1/packaging'))[0]).toMatchObject({ cost_per_pack_millimes: 9100, cost_per_kg_millimes: 1820 });
    expect((await w.get(`/v1/lots/${lot.lotId}/trace`)).packaging).toHaveLength(2);
    expect(await w.recon()).toBe(true);
  });
});

describe('sales: orders, dispatch, payments', () => {
  async function sellable() {
    const w = await world();
    const x = await w.buy({ qty: 600_000, price: 1000, at: T0 }), y = await w.buy({ qty: 600_000, price: 1400, at: T0 + 1000 });
    return { w, x, y };
  }
  it('quote → confirm → partial dispatches (FIFO, lot-traced) → closed; payments; invoice', async () => {
    const { w, x, y } = await sellable();
    const o = await w.ok('sales.order', { customerId: w.customer, kind: 'wholesale', scope: 'local', discountMillimes: 50_000, transportMillimes: 20_000, lines: [{ productId: w.product, grade: 'A', qtyG: 800_000, unitPriceMillimes: 2500 }, { productId: w.product, grade: 'A', qtyG: 200_000, unitPriceMillimes: 3000 }] });
    expect(o.orderNo).toBe('SO-2026-000001'); expect(o.totalMillimes).toBe(2_000_000 + 600_000 - 50_000 + 20_000);
    const lines = (await w.get(`/v1/sales/orders/${o.orderId}`)).lines as any[]; expect(lines).toHaveLength(2);
    expect((await w.run('sales.dispatch', { orderId: o.orderId, all: true })).code).toBe('invalid_state');   // still a quote
    expect((await w.run('sales.pay', { orderId: o.orderId, amountMillimes: 1 })).code).toBe('invalid_state');
    await w.ok('sales.confirm', { orderId: o.orderId });
    const big = lines.find((l) => l.qty_g === 800_000).id, small = lines.find((l) => l.qty_g === 200_000).id;
    // first dispatch: 700 kg of line 1 — all of lot X (600 kg) then 100 kg of lot Y
    const d1 = await w.ok('sales.dispatch', { orderId: o.orderId, lines: [{ lineId: big, qtyG: 700_000 }] });
    expect(d1).toMatchObject({ deliveryNo: 'DN-2026-000001', orderStatus: 'confirmed' }); expect(d1.lines[0].costMillimes).toBe(600_000 + 140_000);
    expect((await w.run('sales.dispatch', { orderId: o.orderId, lines: [{ lineId: big, qtyG: 100_001 }] })).code).toBe('over_delivery');
    let detail = await w.get(`/v1/sales/orders/${o.orderId}`);
    expect(detail.deliveries[0].legs.map((g: any) => [g.lot_number, g.qty_g])).toEqual(expect.arrayContaining([[x.lotNumber, 600_000], [y.lotNumber, 100_000]]));
    expect(detail.delivery_status).toBe('partial'); expect((await w.inv()).reduce((s: number, r: any) => s + r.qty_g, 0)).toBe(500_000);
    // second dispatch completes the order
    const d2 = await w.ok('sales.dispatch', { orderId: o.orderId, all: true }); expect(d2).toMatchObject({ deliveryNo: 'DN-2026-000002', orderStatus: 'closed' });
    detail = await w.get(`/v1/sales/orders/${o.orderId}`); expect(detail).toMatchObject({ status: 'closed', delivery_status: 'full', total_millimes: 2_570_000 });
    expect(await w.inv()).toHaveLength(1); expect(sum(await w.inv(), 'qty_g')).toBe(200_000);
    // payments: partial, cumulative, capped at the order total
    expect((await w.ok('sales.pay', { orderId: o.orderId, amountMillimes: 1_000_000, method: 'cheque' })).outstandingMillimes).toBe(1_570_000);
    expect((await w.run('sales.pay', { orderId: o.orderId, amountMillimes: 1_570_001 })).code).toBe('overpayment');
    await w.ok('sales.pay', { orderId: o.orderId, amountMillimes: 1_570_000 });
    expect((await w.get(`/v1/sales/orders/${o.orderId}`)).payment_status).toBe('paid');
    // one invoice per order
    expect((await w.ok('sales.invoice', { orderId: o.orderId })).invoiceNo).toBe('INV-2026-000001');
    expect((await w.run('sales.invoice', { orderId: o.orderId })).code).toBe('already_exists');
    expect((await w.get(`/v1/lots/${x.lotId}/trace`)).sales[0]).toMatchObject({ order_no: 'SO-2026-000001', customer_name: 'Zitouna SARL' });
    expect(await w.recon()).toBe(true);
  });
  it('never oversells; a failed dispatch is atomic (no delivery, no partial stock removal)', async () => {
    const { w } = await sellable();
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 1_000_000, unitPriceMillimes: 2000 }, { productId: w.product, grade: 'C', qtyG: 1_000, unitPriceMillimes: 2000 }] });
    const r = await w.run('sales.dispatch', { orderId: o.orderId, all: true });
    expect(r).toMatchObject({ status: 'conflict', code: 'insufficient_stock' });
    expect(sum(await w.inv(), 'qty_g')).toBe(1_200_000);
    const d = await w.get(`/v1/sales/orders/${o.orderId}`); expect(d.deliveries).toHaveLength(0); expect(d.delivered_g).toBe(0);
    expect(await w.recon()).toBe(true);
  });
  it('finished goods are sold by pack format; bulk and packaged stock stay separate', async () => {
    const w = await world(); await w.buy({ qty: 100_000, price: 1000 });
    await w.ok('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 10, laborMillimes: 5_000 });
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', packFormat: '5000g', qtyG: 50_000, unitPriceMillimes: 2000 }] });
    await w.ok('sales.dispatch', { orderId: o.orderId, all: true });
    const rows = await w.inv(); expect(rows.filter((r: any) => r.pack_format === '5000g')).toHaveLength(0);
    expect(rows.find((r: any) => r.pack_format === 'bulk').qty_g).toBe(50_000);
    expect((await w.run('sales.order', { customerId: w.customer, lines: [{ productId: w.product, qtyG: 1, unitPriceMillimes: 1, packFormat: 'weird' }] })).code).toBe('invalid_value');
  });
  it('cancel rules and order validation', async () => {
    const { w } = await sellable();
    const q = await w.ok('sales.order', { customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 1000, unitPriceMillimes: 1000 }] });
    await w.ok('sales.cancel', { orderId: q.orderId }); expect((await w.run('sales.confirm', { orderId: q.orderId })).code).toBe('invalid_state');
    const c = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 1000, unitPriceMillimes: 1000 }] });
    await w.ok('sales.dispatch', { orderId: c.orderId, all: true });
    expect((await w.run('sales.cancel', { orderId: c.orderId })).code).toMatch(/invalid_state|has_deliveries/);
    expect((await w.run('sales.order', { customerId: uuid(), lines: [{ productId: w.product, qtyG: 1, unitPriceMillimes: 1 }] })).code).toBe('invalid_reference');
    expect((await w.run('sales.order', { customerId: w.customer, lines: [] })).code).toBe('missing_field');
    expect((await w.run('sales.order', { customerId: w.customer, discountMillimes: 999_999, lines: [{ productId: w.product, qtyG: 1000, unitPriceMillimes: 1000 }] })).code).toBe('invalid_value');
  });
  it('replaying a dispatch (retry after lost response) does not remove stock twice', async () => {
    const { w } = await sellable();
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 100_000, unitPriceMillimes: 2000 }] });
    const op = mkop('sales.dispatch', { orderId: o.orderId, all: true });
    expect((await S.call('POST', '/v1/sync/push', { ops: [op] }, w.b.access)).body.results[0].status).toBe('confirmed');
    expect((await S.call('POST', '/v1/sync/push', { ops: [op] }, w.b.access)).body.results[0].status).toBe('duplicate');
    expect(sum(await w.inv(), 'qty_g')).toBe(1_100_000);
  });
  it('two simultaneous dispatches of the last stock: exactly one wins, stock never goes negative', async () => {
    const w = await world(); await w.buy({ qty: 10_000, price: 1000 });
    const mk = () => w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 10_000, unitPriceMillimes: 2000 }] });
    const [o1, o2] = [await mk(), await mk()];
    const res = await Promise.all([o1, o2].map((o) => w.run('sales.dispatch', { orderId: o.orderId, all: true })));
    expect(res.map((r) => r.status).sort()).toEqual(['confirmed', 'conflict']);
    expect(await w.inv()).toHaveLength(0); expect(await w.recon()).toBe(true);
  });
});

describe('permissions and tenant isolation for operations', () => {
  it('roles gate operations', async () => {
    const w = await world(); await w.buy({ qty: 10_000, price: 1000 });
    const operator = await employee(S, w.b, 'warehouse_operator'), sales = await employee(S, w.b, 'sales_manager'), acc = await employee(S, w.b, 'accountant');
    expect((await w.run('purchase.create', { lotId: uuid(), productId: w.product, grossQtyG: 1, unitPriceMillimes: 1 }, operator)).code).toBe('forbidden');
    expect((await w.run('sales.order', { customerId: w.customer, lines: [{ productId: w.product, qtyG: 1, unitPriceMillimes: 1 }] }, operator)).code).toBe('forbidden');
    expect((await w.run('crate.create', { typeId: w.crateType, count: 1 }, operator)).status).toBe('confirmed');
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 1000, unitPriceMillimes: 1000 }] }, sales);
    expect((await w.run('sales.dispatch', { orderId: o.orderId, all: true }, operator)).code).toBe('forbidden');   // operators cannot dispatch sales
    expect((await w.run('sales.dispatch', { orderId: o.orderId, all: true }, acc)).code).toBe('forbidden');
    expect((await w.run('sales.dispatch', { orderId: o.orderId, all: true }, sales)).status).toBe('confirmed');
  });
  it('another business can never touch these crates, orders, stock positions or lots', async () => {
    const A = await world(), B = await world();
    const { lotId } = await A.buy({ qty: 10_000, price: 1000 });
    const crateA = (await A.ok('crate.create', { typeId: A.crateType, count: 1, locationId: A.L1 })).crates[0].id;
    const o = await A.ok('sales.order', { status: 'confirmed', customerId: A.customer, lines: [{ productId: A.product, grade: 'A', qtyG: 1000, unitPriceMillimes: 1000 }] });
    const key = (await A.inv())[0].bucket_key;
    expect((await B.run('crate.unload', { crateId: crateA })).code).toBe('not_found');
    expect((await B.run('crate.status', { crateId: crateA, status: 'lost' })).code).toBe('not_found');
    expect((await B.run('sales.dispatch', { orderId: o.orderId, all: true })).code).toBe('not_found');
    expect((await B.run('sales.pay', { orderId: o.orderId, amountMillimes: 1 })).code).toBe('not_found');
    expect((await B.run('stock.adjust', { bucketKey: key, deltaG: -1, reason: 'hack attempt' })).code).toBe('not_found');
    expect((await B.run('purchase.pay', { lotId, amountMillimes: 1 })).code).toBe('unknown_lot');
    expect((await B.run('reception.record', { lotId, receivedG: 1, acceptedG: 1, locationId: B.L1 })).code).toBe('unknown_lot');
    expect((await S.call('GET', `/v1/lots/${lotId}/trace`, undefined, B.b.access)).status).toBe(404);
    expect((await S.call('GET', `/v1/sales/orders/${o.orderId}`, undefined, B.b.access)).status).toBe(404);
    expect((await S.call('GET', `/v1/crates/by-code/CRATE-000001`, undefined, B.b.access)).status).toBe(404);
    expect(await A.recon()).toBe(true); expect(await B.recon()).toBe(true);
  });
});
