import { expect } from 'vitest';
import { uuid } from './helpers.js';
import type { setup } from './helpers.js';
let seq = 0;
export const mkop = (kind: string, payload: any, opId = uuid()) => ({ opId, deviceId: 'x', seq: ++seq, kind, createdAt: 1, payload });
export const T0 = Date.UTC(2026, 9, 1);

/** A fully set-up business: product, supplier, customer, warehouse > cold room > two locations. */
export async function createWorld(S: Awaited<ReturnType<typeof setup>>, maxDevices = 5) {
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
export const sum = (rows: any[], k: string) => rows.reduce((s, r) => s + r[k], 0);

