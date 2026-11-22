import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import { DAY, addStock, allocateStock, keyOf, ledgerRow, mustLocation, mustProduct, nextSeq, posInt, strategyOf, takeFromBucket, yearOf, docNo } from './stock.js';
export { BusinessError };

export interface Actor { businessId: string; userId: string; deviceId: string }
export const bucketKey = keyOf;
const n = (v: unknown) => Number(v);
const CUR = ['TND', 'EUR', 'USD', 'SAR', 'GBP'];

/** A purchase creates an independently traceable lot. Price is in `currency`; the base-currency price is derived from the stored rate. */
export async function createPurchase(tx: Tx, a: Actor, p: any) {
  if (!p.lotId || typeof p.lotId !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(p.lotId)) throw new BusinessError('invalid_lot_id', 'lotId (client UUID) required');
  const gross = n(p.grossQtyG), price = n(p.unitPriceMillimes);
  const ex = { transport: n(p.transportMillimes ?? 0), loading: n(p.loadingMillimes ?? 0), unloading: n(p.unloadingMillimes ?? 0), commission: n(p.commissionMillimes ?? 0), other: n(p.otherMillimes ?? p.expensesMillimes ?? 0) };
  if (![gross, price, ...Object.values(ex)].every(Number.isInteger) || gross <= 0 || price < 0 || Object.values(ex).some((x) => x < 0)) throw new BusinessError('invalid_amounts', 'integer grams/millimes required');
  const currency = p.currency ?? 'TND', fx = p.fxRate === undefined ? 1 : n(p.fxRate);
  if (!CUR.includes(currency) || !(fx > 0)) throw new BusinessError('invalid_currency', 'unsupported currency or non-positive rate');
  const product = await mustProduct(tx, a, p.productId);
  if (p.supplierId && !(await tx.query('SELECT 1 FROM suppliers WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.supplierId])).length) throw new BusinessError('invalid_reference', 'supplier not found in this business');
  const at = n(p.purchasedAt ?? Date.now()); const year = new Date(at).getUTCFullYear();
  const seq = (await tx.query(`INSERT INTO lot_counters (business_id,year,last_seq) VALUES ($1,$2,1) ON CONFLICT (business_id,year) DO UPDATE SET last_seq = lot_counters.last_seq+1 RETURNING last_seq`, [a.businessId, year]))[0].last_seq;
  const lotNumber = `LOT-${year}-${String(seq).padStart(6, '0')}`;
  const base = Math.round(price * fx), expenses = Object.values(ex).reduce((x, y) => x + y, 0);
  try {
    await tx.query(`INSERT INTO purchase_lots (id,business_id,lot_number,product_id,supplier_id,supplier_name,purchased_at,gross_qty_g,unit_price_millimes,orig_unit_price_millimes,currency,fx_rate,
        transport_millimes,loading_millimes,unloading_millimes,commission_millimes,other_millimes,expenses_millimes,max_storage_days,notes)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [p.lotId, a.businessId, lotNumber, p.productId, p.supplierId ?? null, p.supplierName ?? null, at, gross, base, price, currency, fx, ex.transport, ex.loading, ex.unloading, ex.commission, ex.other, expenses,
        p.maxStorageDays ?? product.max_storage_days ?? null, p.notes ?? null]);
  } catch (e: any) { if (e?.code === '23503') throw new BusinessError('invalid_reference', 'product or supplier not found in this business'); throw e; }
  return { lotId: p.lotId, lotNumber, goodsMillimes: Math.round((gross * base) / 1000), totalCostMillimes: Math.round((gross * base) / 1000) + expenses };
}

export async function lotDeadline(tx: Tx, a: Actor, lotId: string, receivedAt: number): Promise<number | null> {
  const r = (await tx.query('SELECT l.max_storage_days d1, p.max_storage_days d2 FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1 AND l.id=$2', [a.businessId, lotId]))[0];
  const days = r?.d1 ?? r?.d2; return days ? receivedAt + Number(days) * DAY : null;
}

/** Direct stock receipt into a (loose) location, outside the reception workflow. */
export async function receiveStock(tx: Tx, a: Actor, txId: string, p: any) {
  const qty = posInt(p.qtyG, 'qtyG'); const cost = n(p.costMillimes);
  if (!Number.isInteger(cost) || cost < 0) throw new BusinessError('invalid_cost', 'costMillimes must be a non-negative integer');
  const lot = (await tx.query('SELECT product_id FROM purchase_lots WHERE business_id=$1 AND id=$2', [a.businessId, p.lotId]))[0];
  if (!lot) throw new BusinessError('unknown_lot', 'purchase lot not found', 'conflict');
  if (lot.product_id !== p.productId) throw new BusinessError('lot_product_mismatch', 'lot belongs to another product');
  const at = p.receivedAt ?? Date.now();
  const key = await addStock(tx, a, txId, 'RECEPTION', { productId: p.productId, grade: p.grade ?? 'A', lotId: p.lotId, locationId: p.locationId, crateId: p.crateId ?? null },
    { receivedAt: at, deadline: p.deadline ?? (await lotDeadline(tx, a, p.lotId, at)) }, qty, cost, at);
  return { bucketKey: key };
}

export async function withdrawStock(tx: Tx, a: Actor, txId: string, p: any) {
  const qty = posInt(p.qtyG, 'qtyG');
  const type = p.type ?? 'DISPATCH';
  if (!['DISPATCH', 'LOSS', 'DAMAGE'].includes(type)) throw new BusinessError('invalid_type', 'unsupported withdrawal type');
  const taken = await allocateStock(tx, a, txId, type, { productId: p.productId, grade: p.grade, locationId: p.locationId, lotId: p.lotId, packFormat: p.packFormat ?? 'bulk' }, qty, p.at ?? Date.now(), p.strategy);
  return { legs: taken.map((t) => ({ bucketKey: t.bucketKey, lotId: t.lotId, qtyG: t.qty, costMillimes: t.cost })) };
}

/** Move loose (non-crated) stock between locations, preserving lot, grade, age and cost. */
export async function transferStock(tx: Tx, a: Actor, txId: string, p: any) {
  const qty = posInt(p.qtyG, 'qtyG'); const at = p.at ?? Date.now();
  if (p.fromLocationId === p.toLocationId) throw new BusinessError('same_location', 'source and destination are the same');
  await mustLocation(tx, a, p.fromLocationId); await mustLocation(tx, a, p.toLocationId);
  const taken = await allocateStock(tx, a, txId, 'TRANSFER_OUT', { productId: p.productId, grade: p.grade, lotId: p.lotId, locationId: p.fromLocationId, packFormat: p.packFormat ?? 'bulk', looseOnly: true }, qty, at, p.strategy);
  for (const t of taken) await addStock(tx, a, `${txId}:in`, 'TRANSFER_IN', { productId: t.productId, grade: t.grade, lotId: t.lotId, locationId: p.toLocationId, packFormat: t.packFormat }, { receivedAt: t.receivedAt, deadline: t.deadline }, t.qty, t.cost, at);
  return { moved: taken.map((t) => ({ lotId: t.lotId, qtyG: t.qty, costMillimes: t.cost })) };
}

/** Adjustments always carry a written reason; positive ones are valued at the bucket's average cost unless a cost is supplied. */
export async function adjustStock(tx: Tx, a: Actor, txId: string, p: any, counted = false) {
  const reason = String(p.reason ?? '').trim(); if (reason.length < 3) throw new BusinessError('reason_required', 'a written reason is required for stock adjustments');
  const at = p.at ?? Date.now();
  const cur = (await tx.query(`SELECT bucket_key, lot_id, product_id, grade, location_id, crate_id, pack_format, received_at::float8 received_at, deadline::float8 deadline, qty_g::float8 qty, cost_millimes::float8 cost FROM inventory_balances WHERE business_id=$1 AND bucket_key=$2 FOR UPDATE`, [a.businessId, p.bucketKey]))[0];
  if (!cur) throw new BusinessError('not_found', 'stock position not found');
  if (cur.crate_id) throw new BusinessError('use_crate_ops', 'crated stock must be adjusted through crate operations');
  const delta = counted ? posInt(p.countedG, 'countedG', true) - cur.qty : n(p.deltaG);
  if (!Number.isInteger(delta) || delta === 0) throw new BusinessError('invalid_qty', 'adjustment must be a non-zero integer number of grams');
  if (delta < 0) { const t = await takeFromBucket(tx, a, txId, 'ADJUSTMENT', cur, -delta, at); return { deltaG: delta, costMillimes: -t.cost }; }
  const cost = p.costMillimes !== undefined ? posInt(p.costMillimes, 'costMillimes', true) : cur.qty > 0 ? Math.round((cur.cost * delta) / cur.qty) : (() => { throw new BusinessError('cost_required', 'cost is required to add stock to an empty position'); })();
  await addStock(tx, a, txId, 'ADJUSTMENT', { productId: cur.product_id, grade: cur.grade, lotId: cur.lot_id, locationId: cur.location_id, packFormat: cur.pack_format }, { receivedAt: cur.received_at, deadline: cur.deadline }, delta, cost, at);
  return { deltaG: delta, costMillimes: cost };
}

/** Re-derive balances from the append-only ledger. Any row returned is an integrity violation. */
export async function reconcile(tx: Tx, businessId: string) {
  const stock = await tx.query(`
    SELECT b.bucket_key, b.qty_g::float8 AS balance_qty, COALESCE(l.q,0)::float8 AS ledger_qty, b.cost_millimes::float8 AS balance_cost, COALESCE(l.c,0)::float8 AS ledger_cost
      FROM inventory_balances b LEFT JOIN (SELECT bucket_key, SUM(delta_qty_g) q, SUM(delta_cost_millimes) c FROM inventory_transactions WHERE business_id=$1 GROUP BY 1) l ON l.bucket_key=b.bucket_key
     WHERE b.business_id=$1 AND (b.qty_g <> COALESCE(l.q,0) OR b.cost_millimes <> COALESCE(l.c,0))`, [businessId]);
  // crates must agree with the stock sitting in them
  const crates = await tx.query(`
    SELECT c.code, c.net_g::float8 AS crate_qty, COALESCE(b.q,0)::float8 AS stock_qty FROM crates c
      LEFT JOIN (SELECT crate_id, SUM(qty_g) q FROM inventory_balances WHERE business_id=$1 AND crate_id IS NOT NULL GROUP BY 1) b ON b.crate_id=c.id
     WHERE c.business_id=$1 AND c.net_g <> COALESCE(b.q,0)`, [businessId]);
  return [...stock, ...crates.map((c: any) => ({ bucket_key: `crate:${c.code}`, balance_qty: c.crate_qty, ledger_qty: c.stock_qty, balance_cost: 0, ledger_cost: 0 }))];
}

export { yearOf, docNo, nextSeq, strategyOf, ledgerRow };
