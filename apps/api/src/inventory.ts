import type { Tx } from './db.js';

export class BusinessError extends Error {
  constructor(public code: string, message: string, public kind: 'rejected' | 'conflict' = 'rejected') { super(message); }
}
const n = (v: unknown) => Number(v);
export const bucketKey = (p: { productId: string; grade: string; lotId: string; locationId: string; crateId?: string | null }) =>
  [p.productId, p.grade, p.lotId, p.locationId, p.crateId ?? ''].join('|');

export interface Actor { businessId: string; userId: string; deviceId: string }

async function ledger(tx: Tx, a: Actor, txId: string, type: string, key: string, lotId: string, dq: number, dc: number, at: number) {
  await tx.query(`INSERT INTO inventory_transactions (business_id, tx_id, type, bucket_key, lot_id, delta_qty_g, delta_cost_millimes, at, user_id, device_id)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [a.businessId, txId, type, key, lotId, dq, dc, at, a.userId, a.deviceId]);
}

export async function receiveStock(tx: Tx, a: Actor, txId: string, p: any) {
  const qty = n(p.qtyG), cost = n(p.costMillimes);
  if (!Number.isInteger(qty) || qty <= 0) throw new BusinessError('invalid_qty', 'qtyG must be a positive integer');
  if (!Number.isInteger(cost) || cost < 0) throw new BusinessError('invalid_cost', 'costMillimes must be a non-negative integer');
  const lot = (await tx.query('SELECT product_id FROM purchase_lots WHERE business_id=$1 AND id=$2', [a.businessId, p.lotId]))[0];
  if (!lot) throw new BusinessError('unknown_lot', 'purchase lot not found', 'conflict'); // lot op may not have synced yet / wrong tenant
  if (lot.product_id !== p.productId) throw new BusinessError('lot_product_mismatch', 'lot belongs to another product');
  const key = bucketKey({ ...p, grade: p.grade ?? 'A' });
  await tx.query(`INSERT INTO inventory_balances (business_id,bucket_key,lot_id,product_id,grade,location_id,crate_id,received_at,deadline,qty_g,cost_millimes)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
                  ON CONFLICT (business_id,bucket_key) DO UPDATE SET qty_g = inventory_balances.qty_g + EXCLUDED.qty_g,
                       cost_millimes = inventory_balances.cost_millimes + EXCLUDED.cost_millimes`,
    [a.businessId, key, p.lotId, p.productId, p.grade ?? 'A', p.locationId, p.crateId ?? null, p.receivedAt ?? Date.now(), p.deadline ?? null, qty, cost]);
  await ledger(tx, a, txId, 'RECEPTION', key, p.lotId, qty, cost, p.receivedAt ?? Date.now());
  return { bucketKey: key };
}

export async function withdrawStock(tx: Tx, a: Actor, txId: string, p: any) {
  const qty = n(p.qtyG);
  if (!Number.isInteger(qty) || qty <= 0) throw new BusinessError('invalid_qty', 'qtyG must be a positive integer');
  const type = p.type ?? 'DISPATCH';
  if (!['DISPATCH', 'LOSS', 'DAMAGE'].includes(type)) throw new BusinessError('invalid_type', 'unsupported withdrawal type');
  const strategy = p.strategy ?? (await tx.query('SELECT allocation_strategy s FROM businesses WHERE id=$1', [a.businessId]))[0]?.s ?? 'FIFO';
  const order = strategy === 'FEFO' ? 'deadline ASC NULLS LAST, received_at ASC' : 'received_at ASC';
  const rows = await tx.query(
    `SELECT bucket_key, lot_id, qty_g::float8 q, cost_millimes::float8 c FROM inventory_balances
      WHERE business_id=$1 AND product_id=$2 AND qty_g>0 AND ($3::text IS NULL OR grade=$3) AND ($4::text IS NULL OR location_id=$4)
      ORDER BY ${order} FOR UPDATE`, [a.businessId, p.productId, p.grade ?? null, p.locationId ?? null]);
  const avail = rows.reduce((s: number, r: any) => s + r.q, 0);
  if (avail < qty) throw new BusinessError('insufficient_stock', `requested ${qty} g, available ${avail} g`, 'conflict');
  let need = qty; const legs: any[] = [];
  for (const r of rows) {
    if (need <= 0) break;
    const take = Math.min(r.q, need); need -= take;
    const cost = take === r.q ? r.c : Math.round((r.c * take) / r.q);
    await tx.query('UPDATE inventory_balances SET qty_g=qty_g-$3, cost_millimes=cost_millimes-$4 WHERE business_id=$1 AND bucket_key=$2',
      [a.businessId, r.bucket_key, take, cost]);
    await ledger(tx, a, txId, type, r.bucket_key, r.lot_id, -take, -cost, p.at ?? Date.now());
    legs.push({ bucketKey: r.bucket_key, lotId: r.lot_id, qtyG: take, costMillimes: cost });
  }
  return { legs };
}

export async function createPurchase(tx: Tx, a: Actor, p: any) {
  if (!p.lotId || typeof p.lotId !== 'string') throw new BusinessError('invalid_lot_id', 'lotId (client UUID) required');
  const gross = n(p.grossQtyG), price = n(p.unitPriceMillimes), exp = n(p.expensesMillimes ?? 0);
  if (![gross, price, exp].every(Number.isInteger) || gross <= 0 || price < 0 || exp < 0) throw new BusinessError('invalid_amounts', 'integer grams/millimes required');
  const at = n(p.purchasedAt ?? Date.now()); const year = new Date(at).getUTCFullYear();
  const seq = (await tx.query(`INSERT INTO lot_counters (business_id,year,last_seq) VALUES ($1,$2,1)
      ON CONFLICT (business_id,year) DO UPDATE SET last_seq = lot_counters.last_seq+1 RETURNING last_seq`, [a.businessId, year]))[0].last_seq;
  const lotNumber = `LOT-${year}-${String(seq).padStart(6, '0')}`;
  try {
    await tx.query(`INSERT INTO purchase_lots (id,business_id,lot_number,product_id,supplier_name,purchased_at,gross_qty_g,unit_price_millimes,expenses_millimes)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [p.lotId, a.businessId, lotNumber, p.productId, p.supplierName ?? null, at, gross, price, exp]);
  } catch (e: any) {
    if (/foreign key|violates/i.test(String(e.message))) throw new BusinessError('unknown_product', 'product not found in this business');
    throw e;
  }
  return { lotId: p.lotId, lotNumber };
}

/** Re-derive balances from the append-only ledger. Any row returned is an integrity violation. */
export async function reconcile(tx: Tx, businessId: string) {
  return tx.query(`
    SELECT b.bucket_key, b.qty_g::float8 AS balance_qty, COALESCE(l.q,0)::float8 AS ledger_qty,
           b.cost_millimes::float8 AS balance_cost, COALESCE(l.c,0)::float8 AS ledger_cost
      FROM inventory_balances b
      LEFT JOIN (SELECT bucket_key, SUM(delta_qty_g) q, SUM(delta_cost_millimes) c FROM inventory_transactions WHERE business_id=$1 GROUP BY 1) l
        ON l.bucket_key=b.bucket_key
     WHERE b.business_id=$1 AND (b.qty_g <> COALESCE(l.q,0) OR b.cost_millimes <> COALESCE(l.c,0))`, [businessId]);
}
