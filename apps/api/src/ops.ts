import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import type { Actor } from './inventory.js';
import { createPurchase, receiveStock, withdrawStock } from './inventory.js';
import { ENTITY_BY_KEY, createEntity, deleteEntity, updateEntity } from './crud.js';

export interface OpCtx { now: () => number }
export interface Op { perm: string | ((p: any) => string); run: (tx: Tx, a: Actor, p: any, opId: string, c: OpCtx) => Promise<any> }
export const OPS: Record<string, Op> = {};

const entity = (p: any) => { const e = ENTITY_BY_KEY.get(String(p?.entity)); if (!e) throw new BusinessError('unknown_entity', `unknown entity ${p?.entity}`); return e; };
OPS['crud.create'] = { perm: (p) => entity(p).write, run: (tx, a, p, _id, c) => createEntity(tx, a, entity(p), p.data ?? {}, c.now()) };
OPS['crud.update'] = { perm: (p) => entity(p).write, run: (tx, a, p) => updateEntity(tx, a, entity(p), String(p.id), p.data ?? {}) };
OPS['crud.delete'] = { perm: (p) => entity(p).write, run: (tx, a, p) => deleteEntity(tx, a, entity(p), String(p.id)) };
OPS['purchase.create'] = { perm: 'purchase.write', run: (tx, a, p) => createPurchase(tx, a, p) };
OPS['stock.receive'] = { perm: 'stock.write', run: (tx, a, p, id) => receiveStock(tx, a, id, p) };
OPS['stock.withdraw'] = { perm: 'stock.write', run: (tx, a, p, id) => withdrawStock(tx, a, id, p) };

// ---- stock movements & corrections ----
import { adjustStock, transferStock } from './inventory.js';
import { STOCK_OPS } from './ops-stock.js';
import { PRODUCTION_OPS } from './ops-production.js';
import { SALES_OPS } from './ops-sales.js';
import { EDIT_OPS } from './ops-edit.js';
import { addStock, audit } from './stock.js';
OPS['stock.transfer'] = { perm: 'stock.write', run: (tx, a, p, id) => transferStock(tx, a, id, p) };
OPS['stock.adjust'] = { perm: 'stock.write', run: (tx, a, p, id) => adjustStock(tx, a, id, p, false) };
/** Value-only correction: quantity stays, the recorded cost of this stock position changes. Always logged with a reason. */
OPS['stock.revalue'] = { perm: 'stock.write', run: async (tx, a, p, id) => {
  const reason = String(p.reason ?? '').trim(); if (reason.length < 3) throw new BusinessError('reason_required', 'a written reason is required');
  const cur = (await tx.query(`SELECT bucket_key, lot_id, product_id, grade, location_id, crate_id, pack_format, received_at::float8 received_at, deadline::float8 deadline, cost_millimes::float8 cost FROM inventory_balances WHERE business_id=$1 AND bucket_key=$2 FOR UPDATE`, [a.businessId, p.bucketKey]))[0];
  if (!cur) throw new BusinessError('not_found', 'stock position not found');
  const next = Number(p.newCostMillimes); if (!Number.isInteger(next) || next < 0) throw new BusinessError('invalid_value', 'newCostMillimes must be a non-negative integer');
  const delta = next - cur.cost; if (delta === 0) throw new BusinessError('nothing_to_update', 'the value is already this amount');
  await addStock(tx, a, id, 'ADJUSTMENT', { productId: cur.product_id, grade: cur.grade, lotId: cur.lot_id, locationId: cur.location_id, crateId: cur.crate_id ?? undefined, packFormat: cur.pack_format }, { receivedAt: cur.received_at, deadline: cur.deadline }, 0, delta, Date.now());
  await audit(tx, a, 'stock.revalued', { bucket: cur.bucket_key, from: cur.cost, to: next, reason });
  return { deltaCostMillimes: delta };
} };
OPS['stock.count'] = { perm: 'stock.write', run: (tx, a, p, id) => adjustStock(tx, a, id, p, true) };
Object.assign(OPS, STOCK_OPS, PRODUCTION_OPS, SALES_OPS, EDIT_OPS);
