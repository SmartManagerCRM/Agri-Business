import { describe, it, expect, beforeAll } from 'vitest';
import { setup, uuid, employee } from './helpers.js';
import { createWorld, T0, sum } from './world.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 60_000);
const world = (n = 8) => createWorld(S, n);
const del = (w: any, path: string) => S.call('DELETE', path, undefined, w.b.access);

describe('delete guards on master data', () => {
  it('refuses to remove records that live data depends on, allows it once they are free', async () => {
    const w = await world(); await w.buy({ qty: 10_000, price: 1000 });
    expect((await del(w, `/v1/products/${w.product}`)).body.error.code).toBe('in_use');          // has stock
    expect((await del(w, `/v1/locations/${w.L1}`)).body.error.code).toBe('in_use');              // stock stored there
    expect((await del(w, `/v1/cold-rooms/${w.cr}`)).body.error.code).toBe('in_use');             // has locations
    expect((await del(w, `/v1/warehouses/${w.wh}`)).body.error.code).toBe('in_use');
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 1000, unitPriceMillimes: 1000 }] });
    expect((await del(w, `/v1/customers/${w.customer}`)).body.error.code).toBe('in_use');        // open order
    await w.ok('sales.dispatch', { orderId: o.orderId, all: true });
    expect((await del(w, `/v1/customers/${w.customer}`)).status).toBe(200);                      // order closed → free
    expect((await del(w, `/v1/locations/${w.L2}`)).status).toBe(200);                            // empty location is fine
    expect((await del(w, `/v1/suppliers/${w.supplier}`)).status).toBe(200);
    const ct = await w.ok('crate.create', { typeId: w.crateType, count: 1 }); expect((await del(w, `/v1/crate-types/${w.crateType}`)).body.error.code).toBe('in_use');
    expect(ct.crates).toHaveLength(1);
  });
  it('master data can be edited', async () => {
    const w = await world();
    expect((await S.call('PATCH', `/v1/cold-rooms/${w.cr}`, { temp_max_c: 6, status: 'maintenance' }, w.b.access)).status).toBe(200);
    expect((await S.call('PATCH', `/v1/locations/${w.L1}`, { capacity_g: 99 }, w.b.access)).status).toBe(200);
    expect((await S.call('PATCH', `/v1/customers/${w.customer}`, { phone: '1' }, w.b.access)).status).toBe(200);
    const room = (await w.get('/v1/cold-rooms'))[0]; expect(room).toMatchObject({ status: 'maintenance' }); expect(Number(room.temp_max_c)).toBe(6);
  });
  it('removes an employee: login stops at once and they vanish from the list', async () => {
    const w = await world(); const tok = await employee(S, w.b, 'warehouse_operator');
    const id = (await w.get('/v1/employees')).find((e: any) => e.role === 'warehouse_operator').id;
    expect((await S.call('GET', '/v1/me', undefined, tok)).status).toBe(200);
    expect((await del(w, `/v1/employees/${id}`)).status).toBe(200);
    expect((await S.call('GET', '/v1/me', undefined, tok)).status).toBe(403);
    expect((await w.get('/v1/employees')).some((e: any) => e.id === id)).toBe(false);
    expect((await del(w, `/v1/employees/${id}`)).status).toBe(404);
  });
});

describe('purchases: edit and delete', () => {
  it('before reception everything can change; the numbers follow', async () => {
    const w = await world(); const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, supplierId: w.supplier, grossQtyG: 1_000_000, unitPriceMillimes: 1000, transportMillimes: 100_000, purchasedAt: T0 });
    await w.ok('purchase.update', { lotId, grossQtyG: 2_000_000, unitPriceMillimes: 1100, transportMillimes: 50_000, loadingMillimes: 10_000, notes: 'corrected' });
    const lot = (await w.get(`/v1/purchases/${lotId}`)); expect(lot).toMatchObject({ gross_g: 2_000_000, unit_price_millimes: 1100, expenses_millimes: 60_000, goods_millimes: 2_200_000, total_cost_millimes: 2_260_000, notes: 'corrected' });
    await w.ok('purchase.update', { lotId, currency: 'EUR', fxRate: 3, unitPriceMillimes: 400 }); expect((await w.get(`/v1/purchases/${lotId}`)).unit_price_millimes).toBe(1200);
    expect((await w.run('purchase.update', { lotId })).code).toBe('nothing_to_update');
  });
  it('after reception only non-cost fields change; deleting needs a clean purchase', async () => {
    const w = await world(); const { lotId } = await w.buy({ qty: 100_000, price: 1000 });
    expect((await w.run('purchase.update', { lotId, unitPriceMillimes: 5 })).code).toBe('has_receptions');
    expect((await w.ok('purchase.update', { lotId, notes: 'ok', supplierId: w.supplier })).lotId).toBe(lotId);
    expect((await w.run('purchase.delete', { lotId })).code).toBe('has_receptions');
    const fresh = uuid(); await w.ok('purchase.create', { lotId: fresh, productId: w.product, grossQtyG: 1000, unitPriceMillimes: 1000 });
    await w.ok('purchase.pay', { lotId: fresh, amountMillimes: 1 }); expect((await w.run('purchase.delete', { lotId: fresh })).code).toBe('in_use');
    expect((await w.run('purchase.update', { lotId: fresh, unitPriceMillimes: 0 })).code).toBe('overpayment');   // would owe less than already paid
    const pid = (await w.get(`/v1/purchases/${fresh}`)).payments[0].id; await w.ok('payment.void', { paymentId: pid, refType: 'lot' });
    await w.ok('purchase.delete', { lotId: fresh }); expect((await w.get('/v1/purchases')).some((l: any) => l.id === fresh)).toBe(false);
  });
});

describe('reception: void', () => {
  it('reverses stock, cost and lot counters exactly and can then be re-recorded', async () => {
    const w = await world(); const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 1_000_000, unitPriceMillimes: 1200, transportMillimes: 250_000, purchasedAt: T0 });
    const r = await w.ok('reception.record', { lotId, receivedG: 1_000_000, acceptedG: 950_000, rejectedG: 50_000, grade: 'A', locationId: w.L1, inspectedAt: T0 });
    expect(sum(await w.inv(), 'cost_millimes')).toBe(1_450_000);
    await w.ok('reception.void', { receptionId: r.receptionId });
    expect(await w.inv()).toHaveLength(0); expect(await w.recon()).toBe(true);
    expect(await w.get(`/v1/purchases/${lotId}`)).toMatchObject({ received_g: 0, accepted_g: 0, rejected_g: 0, receptions: [] });
    const again = await w.ok('reception.record', { lotId, receivedG: 1_000_000, acceptedG: 990_000, rejectedG: 10_000, grade: 'A', locationId: w.L1, inspectedAt: T0 });
    expect(again.costAllocatedMillimes).toBe(1_450_000);                       // the whole purchase cost lands on the corrected quantity
    expect(sum(await w.inv(), 'qty_g')).toBe(990_000); expect(await w.recon()).toBe(true);
  });
  it('crated receptions empty their crates again', async () => {
    const w = await world(); const [{ id: c1 }, { id: c2 }] = (await w.ok('crate.create', { typeId: w.crateType, count: 2, locationId: w.L1 })).crates; const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 40_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    const r = await w.ok('reception.record', { lotId, receivedG: 40_000, acceptedG: 40_000, locationId: w.L1, inspectedAt: T0, crates: [{ crateId: c1, qtyG: 25_000 }, { crateId: c2, qtyG: 15_000 }] });
    await w.ok('reception.void', { receptionId: r.receptionId });
    expect((await w.get('/v1/crates')).map((c: any) => [c.status, c.net_g])).toEqual([['empty', 0], ['empty', 0]]); expect(await w.recon()).toBe(true);
  });
  it('is refused once the stock was moved or used, and changes nothing', async () => {
    const w = await world(); const lot = await w.buy({ qty: 100_000, price: 1000 });
    const rid = (await w.get(`/v1/purchases/${lot.lotId}`)).receptions[0].id;
    await w.ok('stock.transfer', { productId: w.product, fromLocationId: w.L1, toLocationId: w.L2, qtyG: 10_000 });
    expect((await w.run('reception.void', { receptionId: rid })).code).toBe('stock_already_used');
    expect(sum(await w.inv(), 'qty_g')).toBe(100_000); expect(await w.recon()).toBe(true);
    expect((await w.run('reception.void', { receptionId: uuid() })).code).toBe('not_found');
  });
});

describe('processing and packaging: void', () => {
  it('processing void restores the inputs with their exact cost; refused once outputs are packaged', async () => {
    const w = await world();
    const x = await w.buy({ qty: 1_000_000, price: 1000, at: T0 }), y = await w.buy({ qty: 1_000_000, price: 1300, at: T0 + 1000 });
    const before = (await w.inv()).map((r: any) => [r.lot_id, r.qty_g, r.cost_millimes]).sort();
    const run = await w.ok('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 2_000_000 }], outputs: [{ grade: 'A', qtyG: 1_000_000, locationId: w.L1 }, { grade: 'B', qtyG: 650_000, locationId: w.L1 }], lossG: 350_000, expenseMillimes: 100_000, performedAt: T0 + 5000 });
    expect(sum(await w.inv(), 'cost_millimes')).toBe(2_400_000);
    await w.ok('processing.void', { opId: run.opId });
    expect((await w.inv()).map((r: any) => [r.lot_id, r.qty_g, r.cost_millimes]).sort()).toEqual(before);    // identical to before, to the millime
    expect(await w.get('/v1/processing')).toEqual([]); expect(await w.recon()).toBe(true);
    const run2 = await w.ok('processing.run', { productId: w.product, inputs: [{ grade: 'A', qtyG: 2_000_000 }], outputs: [{ grade: 'A', qtyG: 2_000_000, locationId: w.L1 }] });
    await w.ok('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 10 });
    expect((await w.run('processing.void', { opId: run2.opId })).code).toBe('stock_already_used');
    expect(x.lotId && y.lotId).toBeTruthy(); expect(await w.recon()).toBe(true);
  });
  it('packaging void returns the bulk stock; refused after the cartons were sold', async () => {
    const w = await world(); await w.buy({ qty: 100_000, price: 1700 });
    const pk = await w.ok('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 10, laborMillimes: 5_000 });
    expect((await w.inv()).find((r: any) => r.pack_format === '5000g')).toMatchObject({ qty_g: 50_000, cost_millimes: 90_000 });   // half the stock (85,000) + labour (5,000)
    await w.ok('packaging.void', { opId: pk.opId });
    expect(await w.inv()).toHaveLength(1); expect((await w.inv())[0]).toMatchObject({ pack_format: 'bulk', qty_g: 100_000, cost_millimes: 170_000 }); expect(await w.get('/v1/packaging')).toEqual([]);
    const pk2 = await w.ok('packaging.run', { productId: w.product, grade: 'A', formatId: w.fmt5, packs: 10 });
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', packFormat: '5000g', qtyG: 20_000, unitPriceMillimes: 3000 }] }); await w.ok('sales.dispatch', { orderId: o.orderId, all: true });
    expect((await w.run('packaging.void', { opId: pk2.opId })).code).toBe('stock_already_used'); expect(await w.recon()).toBe(true);
  });
});

describe('sales: edit, delete, void', () => {
  async function order() {
    const w = await world(); await w.buy({ qty: 500_000, price: 1000 }); await w.buy({ qty: 500_000, price: 1400, at: T0 + 1000 });
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, discountMillimes: 10_000, lines: [{ productId: w.product, grade: 'A', qtyG: 600_000, unitPriceMillimes: 2000 }] });
    return { w, o };
  }
  it('a quote or undelivered order can be fully edited; totals follow', async () => {
    const { w, o } = await order(); const lineId = (await w.get(`/v1/sales/orders/${o.orderId}`)).lines[0].id;
    const u = await w.ok('sales.update', { orderId: o.orderId, customerId: w.customer, kind: 'retail', discountMillimes: 0, transportMillimes: 5_000, lines: [{ productId: w.product, grade: 'A', qtyG: 300_000, unitPriceMillimes: 2500 }, { productId: w.product, grade: 'A', qtyG: 100_000, unitPriceMillimes: 2600 }], notes: 'revised' });
    expect(u.totalMillimes).toBe(750_000 + 260_000 + 5_000);
    const d = await w.get(`/v1/sales/orders/${o.orderId}`); expect(d).toMatchObject({ kind: 'retail', notes: 'revised', total_millimes: 1_015_000 }); expect(d.lines).toHaveLength(2); expect(d.lines.some((l: any) => l.id === lineId)).toBe(false);
    expect((await w.run('sales.update', { orderId: o.orderId, customerId: uuid(), lines: [{ productId: w.product, qtyG: 1, unitPriceMillimes: 1 }] })).code).toBe('invalid_reference');
  });
  it('payments already taken cannot exceed a reduced total; payments can be edited and removed', async () => {
    const { w, o } = await order(); await w.ok('sales.pay', { orderId: o.orderId, amountMillimes: 1_000_000 });
    expect((await w.run('sales.update', { orderId: o.orderId, customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 100_000, unitPriceMillimes: 2000 }] })).code).toBe('overpayment');
    const pid = (await w.get(`/v1/sales/orders/${o.orderId}`)).payments[0].id;
    await w.ok('payment.update', { paymentId: pid, refType: 'order', amountMillimes: 400_000, method: 'bank' });
    expect((await w.get(`/v1/sales/orders/${o.orderId}`)).payments[0]).toMatchObject({ amount_millimes: 400_000, method: 'bank' });
    expect((await w.run('payment.update', { paymentId: pid, refType: 'order', amountMillimes: 9_999_999 })).code).toBe('overpayment');
    await w.ok('payment.void', { paymentId: pid, refType: 'order' }); expect((await w.get(`/v1/sales/orders/${o.orderId}`)).paid_millimes).toBe(0);
  });
  it('delivery void returns the exact kilos and cost to their lots and reopens the order; then it can be deleted', async () => {
    const { w, o } = await order(); const before = (await w.inv()).map((r: any) => [r.lot_id, r.qty_g, r.cost_millimes]).sort();
    const d = await w.ok('sales.dispatch', { orderId: o.orderId, all: true }); expect(d.orderStatus).toBe('closed');
    await w.ok('sales.invoice', { orderId: o.orderId });
    expect((await w.run('sales.update', { orderId: o.orderId, customerId: w.customer, lines: [{ productId: w.product, qtyG: 1, unitPriceMillimes: 1 }] })).code).toBe('has_deliveries');
    expect((await w.run('sales.delete', { orderId: o.orderId })).code).toBe('has_deliveries');
    await w.ok('delivery.void', { deliveryId: d.deliveryId });
    expect((await w.inv()).map((r: any) => [r.lot_id, r.qty_g, r.cost_millimes]).sort()).toEqual(before); expect(await w.recon()).toBe(true);
    const det = await w.get(`/v1/sales/orders/${o.orderId}`); expect(det).toMatchObject({ status: 'confirmed', delivered_g: 0, delivery_status: 'none' }); expect(det.deliveries).toEqual([]);
    expect((await w.get(`/v1/finance/summary?from=0&to=${S.clock.t}`)).profit).toMatchObject({ revenue: 0, costOfGoodsSold: 0 });   // revenue disappears with the delivery
    expect((await w.run('sales.delete', { orderId: o.orderId })).code).toBe('has_invoice');
    await w.ok('invoice.void', { orderId: o.orderId }); await w.ok('sales.delete', { orderId: o.orderId });
    expect((await w.get('/v1/sales/orders')).some((x: any) => x.id === o.orderId)).toBe(false);
  });
  it('voiding a delivery puts crated stock back into its crate', async () => {
    const w = await world(); const [{ id: c1 }] = (await w.ok('crate.create', { typeId: w.crateType, count: 1, locationId: w.L1 })).crates; const lotId = uuid();
    await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 20_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    await w.ok('reception.record', { lotId, receivedG: 20_000, acceptedG: 20_000, locationId: w.L1, inspectedAt: T0, crates: [{ crateId: c1, qtyG: 20_000 }] });
    const o = await w.ok('sales.order', { status: 'confirmed', customerId: w.customer, lines: [{ productId: w.product, grade: 'A', qtyG: 20_000, unitPriceMillimes: 2000 }] });
    const d = await w.ok('sales.dispatch', { orderId: o.orderId, all: true }); expect((await w.get('/v1/crates'))[0]).toMatchObject({ status: 'empty', net_g: 0 });
    await w.ok('delivery.void', { deliveryId: d.deliveryId }); expect((await w.get('/v1/crates'))[0]).toMatchObject({ status: 'occupied', net_g: 20_000 }); expect(await w.recon()).toBe(true);
  });
});

describe('crates: edit and delete', () => {
  it('capacity and notes can change; only empty crates can be deleted', async () => {
    const w = await world(); const [{ id }] = (await w.ok('crate.create', { typeId: w.crateType, count: 1, locationId: w.L1 })).crates;
    await w.ok('crate.update', { crateId: id, maxG: 30_000, notes: 'blue lid' }); expect((await w.get('/v1/crates'))[0]).toMatchObject({ max_g: 30_000, notes: 'blue lid' });
    const lotId = uuid(); await w.ok('purchase.create', { lotId, productId: w.product, grossQtyG: 20_000, unitPriceMillimes: 1000, purchasedAt: T0 });
    await w.ok('reception.record', { lotId, receivedG: 20_000, acceptedG: 20_000, locationId: w.L1, inspectedAt: T0, crates: [{ crateId: id, qtyG: 20_000 }] });
    expect((await w.run('crate.update', { crateId: id, maxG: 10_000 })).code).toBe('crate_capacity'); expect((await w.run('crate.delete', { crateId: id })).code).toBe('crate_not_empty');
    await w.ok('crate.unload', { crateId: id }); await w.ok('crate.delete', { crateId: id }); expect(await w.get('/v1/crates')).toEqual([]);
  });
});

describe('permissions and tenant isolation for edits', () => {
  it('roles gate edits; another business can touch none of it', async () => {
    const A = await world(), B = await world(); const op = await employee(S, A.b, 'warehouse_operator'), acc = await employee(S, A.b, 'accountant');
    const lot = await A.buy({ qty: 10_000, price: 1000 }); const rid = (await A.get(`/v1/purchases/${lot.lotId}`)).receptions[0].id;
    expect((await A.run('purchase.update', { lotId: lot.lotId, notes: 'x' }, op)).code).toBe('forbidden');
    expect((await A.run('sales.delete', { orderId: uuid() }, op)).code).toBe('forbidden');
    expect((await A.run('payment.void', { paymentId: uuid(), refType: 'order' }, op)).code).toBe('forbidden');
    expect((await A.run('reception.void', { receptionId: rid }, acc)).code).toBe('forbidden');
    for (const [kind, payload] of [['reception.void', { receptionId: rid }], ['purchase.update', { lotId: lot.lotId, notes: 'x' }], ['purchase.delete', { lotId: lot.lotId }]] as const)
      expect(['not_found', 'unknown_lot']).toContain((await B.run(kind, payload)).code);
    expect((await A.get(`/v1/purchases/${lot.lotId}`)).receptions).toHaveLength(1);
    expect(await A.recon()).toBe(true);
  });
});

describe('reception over-receipt and value correction', () => {
  it('refuses to receive more than was purchased', async () => {
    const w = await world(); const lot = await w.ok('purchase.create', { lotId: uuid(), productId: w.product, grossQtyG: 1000, unitPriceMillimes: 1000, currency: 'TND', fxRate: 1, purchasedAt: T0 });
    const r = await w.run('reception.record', { lotId: lot.lotId, receivedG: 2000, acceptedG: 2000, locationId: w.L1, grade: 'A' });
    expect(r.code).toBe('over_receipt'); expect(await w.inv()).toHaveLength(0);
  });
  it('stock.revalue changes only the cost, keeps quantity, and the ledger still reconciles', async () => {
    const w = await world(); await w.buy({ qty: 10_000, price: 1000 }); const row = (await w.inv())[0];
    await w.ok('stock.revalue', { bucketKey: row.bucket_key, newCostMillimes: row.cost_millimes + 500, reason: 'fix' });
    const after = (await w.inv())[0]; expect(after.qty_g).toBe(row.qty_g); expect(after.cost_millimes).toBe(row.cost_millimes + 500); expect(await w.recon()).toBe(true);
    expect((await w.run('stock.revalue', { bucketKey: row.bucket_key, newCostMillimes: 1 })).code).toBe('reason_required');
  });
});

describe('same-day entries count in period totals', () => {
  it('a purchase dated later today (noon) is included when the period ends now', async () => {
    const w = await world(); await w.ok('purchase.create', { lotId: uuid(), productId: w.product, grossQtyG: 1000, unitPriceMillimes: 1000, currency: 'TND', fxRate: 1, purchasedAt: T0 + 6 * 3_600_000 });
    const d = await S.call('GET', `/v1/analytics/dashboard?from=${T0 - 86_400_000}&to=${T0}`, undefined, w.b.access);
    expect(d.body.financial.total_purchases).toBe(1000);
  });
});
