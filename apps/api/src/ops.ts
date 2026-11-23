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
OPS['stock.transfer'] = { perm: 'stock.write', run: (tx, a, p, id) => transferStock(tx, a, id, p) };
OPS['stock.adjust'] = { perm: 'stock.write', run: (tx, a, p, id) => adjustStock(tx, a, id, p, false) };
OPS['stock.count'] = { perm: 'stock.write', run: (tx, a, p, id) => adjustStock(tx, a, id, p, true) };
Object.assign(OPS, STOCK_OPS, PRODUCTION_OPS, SALES_OPS, EDIT_OPS);
