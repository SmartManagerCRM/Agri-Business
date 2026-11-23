import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import type { Actor } from './inventory.js';

export type Strategy = 'FIFO' | 'FEFO';
export interface Spec { productId: string; grade: string; lotId: string; locationId: string; crateId?: string | null; packFormat?: string }
export interface Taken { bucketKey: string; lotId: string; productId: string; grade: string; locationId: string; crateId: string | null; packFormat: string; qty: number; cost: number; receivedAt: number; deadline: number | null }

/** Bucket identity. Bulk keys keep the original 5-part format; finished goods append their pack format. */
export const keyOf = (s: Spec) => [s.productId, s.grade, s.lotId, s.locationId, s.crateId ?? ''].join('|') + (s.packFormat && s.packFormat !== 'bulk' ? `|${s.packFormat}` : '');
export const DAY = 86_400_000;

export async function ledgerRow(tx: Tx, a: Actor, txId: string, type: string, key: string, lotId: string, dq: number, dc: number, at: number) {
  await tx.query(`INSERT INTO inventory_transactions (business_id, tx_id, type, bucket_key, lot_id, delta_qty_g, delta_cost_millimes, at, user_id, device_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [a.businessId, txId, type, key, lotId, dq, dc, at, a.userId, a.deviceId]);
}

export function posInt(v: unknown, name: string, allowZero = false): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || (!allowZero && n === 0)) throw new BusinessError('invalid_qty', `${name} must be a ${allowZero ? 'non-negative' : 'positive'} integer`);
  return n;
}

/** Add stock to a bucket (creating it if needed) and append the ledger row. Crate-aware callers must update the crate themselves. */
export async function addStock(tx: Tx, a: Actor, txId: string, type: string, s: Spec, meta: { receivedAt: number; deadline?: number | null }, qty: number, cost: number, at: number) {
  const key = keyOf(s);
  await tx.query(`INSERT INTO inventory_balances (business_id,bucket_key,lot_id,product_id,grade,location_id,crate_id,pack_format,received_at,deadline,qty_g,cost_millimes)
                  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
                  ON CONFLICT (business_id,bucket_key) DO UPDATE SET qty_g = inventory_balances.qty_g + EXCLUDED.qty_g, cost_millimes = inventory_balances.cost_millimes + EXCLUDED.cost_millimes,
                    received_at = LEAST(inventory_balances.received_at, EXCLUDED.received_at)`,
    [a.businessId, key, s.lotId, s.productId, s.grade, s.locationId, s.crateId ?? null, s.packFormat ?? 'bulk', meta.receivedAt, meta.deadline ?? null, qty, cost]);
  await ledgerRow(tx, a, txId, type, key, s.lotId, qty, cost, at);
  return key;
}

const CRATE_KIND: Record<string, string> = { DISPATCH: 'dispatch', LOSS: 'loss', DAMAGE: 'damage', PROCESS_IN: 'processing', PACK_IN: 'packaging', TRANSFER_OUT: 'transfer', ADJUSTMENT: 'adjustment' };

/** Remove `qty` from one (already locked) bucket row. Keeps crate contents in sync automatically. */
export async function takeFromBucket(tx: Tx, a: Actor, txId: string, type: string, row: any, qty: number, at: number, quiet = false, exactCost?: number): Promise<Taken> {
  if (row.qty < qty) throw new BusinessError('insufficient_stock', `requested ${qty} g, available ${row.qty} g`, 'conflict');
  if (exactCost !== undefined && exactCost > row.cost) throw new BusinessError('stock_already_used', 'the stock has changed since this record was made', 'conflict');
  const cost = exactCost !== undefined ? exactCost : qty === row.qty ? row.cost : Math.round((row.cost * qty) / row.qty); // exact drain leaves no cost residue
  await tx.query('UPDATE inventory_balances SET qty_g=qty_g-$3, cost_millimes=cost_millimes-$4 WHERE business_id=$1 AND bucket_key=$2', [a.businessId, row.bucket_key, qty, cost]);
  await ledgerRow(tx, a, txId, type, row.bucket_key, row.lot_id, -qty, -cost, at);
  if (row.crate_id) {
    await tx.query(`UPDATE crates SET net_g = net_g-$3, status = CASE WHEN net_g-$3=0 AND status='occupied' THEN 'empty' ELSE status END,
                      product_id = CASE WHEN net_g-$3=0 THEN NULL ELSE product_id END, lot_id = CASE WHEN net_g-$3=0 THEN NULL ELSE lot_id END, grade = CASE WHEN net_g-$3=0 THEN NULL ELSE grade END,
                      loaded_at = CASE WHEN net_g-$3=0 THEN NULL ELSE loaded_at END WHERE business_id=$1 AND id=$2`, [a.businessId, row.crate_id, qty]);
    if (!quiet) await tx.query(`INSERT INTO crate_movements (business_id,crate_id,kind,from_location,product_id,lot_id,qty_g,at,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [a.businessId, row.crate_id, CRATE_KIND[type] ?? 'withdraw', row.location_id, row.product_id, row.lot_id, qty, at, a.userId]);
  }
  return { bucketKey: row.bucket_key, lotId: row.lot_id, productId: row.product_id, grade: row.grade, locationId: row.location_id, crateId: row.crate_id ?? null, packFormat: row.pack_format, qty, cost, receivedAt: row.received_at, deadline: row.deadline ?? null };
}

export interface Filter { productId: string; grade?: string | null; lotId?: string | null; locationId?: string | null; packFormat?: string; looseOnly?: boolean; bucketKey?: string }
export async function strategyOf(tx: Tx, businessId: string): Promise<Strategy> {
  return ((await tx.query('SELECT allocation_strategy s FROM businesses WHERE id=$1', [businessId]))[0]?.s ?? 'FIFO') as Strategy;
}
export async function pickBuckets(tx: Tx, a: Actor, f: Filter, strategy: Strategy) {
  const order = strategy === 'FEFO' ? 'deadline ASC NULLS LAST, received_at ASC, bucket_key' : 'received_at ASC, bucket_key';
  return tx.query(`SELECT bucket_key, lot_id, product_id, grade, location_id, crate_id, pack_format, received_at::float8 received_at, deadline::float8 deadline, qty_g::float8 qty, cost_millimes::float8 cost
      FROM inventory_balances WHERE business_id=$1 AND product_id=$2 AND qty_g>0 AND pack_format=$3
        AND ($4::text IS NULL OR grade=$4) AND ($5::text IS NULL OR lot_id=$5) AND ($6::text IS NULL OR location_id=$6) AND (NOT $7::boolean OR crate_id IS NULL) AND ($8::text IS NULL OR bucket_key=$8)
      ORDER BY ${order} FOR UPDATE`, [a.businessId, f.productId, f.packFormat ?? 'bulk', f.grade ?? null, f.lotId ?? null, f.locationId ?? null, !!f.looseOnly, f.bucketKey ?? null]);
}
/** Take `qty` using FIFO/FEFO across matching buckets. All-or-nothing: throws before any mutation when stock is short. */
export async function allocateStock(tx: Tx, a: Actor, txId: string, type: string, f: Filter, qty: number, at: number, strategy?: Strategy): Promise<Taken[]> {
  const st = strategy ?? (await strategyOf(tx, a.businessId));
  const rows = await pickBuckets(tx, a, f, st);
  const avail = rows.reduce((s: number, r: any) => s + r.qty, 0);
  if (avail < qty) throw new BusinessError('insufficient_stock', `requested ${qty} g, available ${avail} g`, 'conflict');
  let need = qty; const out: Taken[] = [];
  for (const r of rows) { if (need <= 0) break; const take = Math.min(r.qty, need); need -= take; out.push(await takeFromBucket(tx, a, txId, type, r, take, at)); }
  return out;
}

export async function nextSeq(tx: Tx, businessId: string, name: string, year: number): Promise<number> {
  return (await tx.query(`INSERT INTO counters (business_id,name,year,last_seq) VALUES ($1,$2,$3,1) ON CONFLICT (business_id,name,year) DO UPDATE SET last_seq=counters.last_seq+1 RETURNING last_seq`, [businessId, name, year]))[0].last_seq as number;
}
export const docNo = (prefix: string, year: number, seq: number) => `${prefix}-${year}-${String(seq).padStart(6, '0')}`;
export const yearOf = (ms: number) => new Date(ms).getUTCFullYear();

/** Largest-remainder split: parts always sum exactly to `total`. */
export function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((x, y) => x + y, 0);
  if (!weights.length) return [];
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum), fl = raw.map(Math.floor);
  let rest = total - fl.reduce((x, y) => x + y, 0);
  raw.map((r, i) => ({ i, f: r - fl[i] })).sort((x, y) => y.f - x.f).forEach((o) => { if (rest > 0) { fl[o.i]++; rest--; } });
  return fl;
}

export async function mustLocation(tx: Tx, a: Actor, id: unknown): Promise<string> {
  if (typeof id !== 'string' || !id) throw new BusinessError('missing_field', 'locationId is required');
  if (!(await tx.query('SELECT 1 FROM locations WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, id])).length) throw new BusinessError('invalid_reference', 'storage location not found in this business');
  return id;
}
export async function mustProduct(tx: Tx, a: Actor, id: unknown) {
  const r = (await tx.query('SELECT id, max_storage_days FROM products WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, id]))[0];
  if (!r) throw new BusinessError('invalid_reference', 'product not found in this business');
  return r as { id: string; max_storage_days: number | null };
}

/** Lock one stock position in the shape takeFromBucket expects. */
export async function lockBucket(tx: Tx, a: Actor, key: string) {
  return (await tx.query(`SELECT bucket_key, lot_id, product_id, grade, location_id, crate_id, pack_format, received_at::float8 received_at, deadline::float8 deadline, qty_g::float8 qty, cost_millimes::float8 cost FROM inventory_balances WHERE business_id=$1 AND bucket_key=$2 FOR UPDATE`, [a.businessId, key]))[0] ?? null;
}
/** Put exact quantity and cost back into the position it came from (used by voids). Crated stock goes back into its crate when that is still possible, otherwise loose at the same location. */
export async function restoreToBucket(tx: Tx, a: Actor, txId: string, key: string, qty: number, cost: number, at: number) {
  const row = await lockBucket(tx, a, key); if (!row) throw new BusinessError('not_found', 'the stock position no longer exists');
  const spec: Spec = { productId: row.product_id, grade: row.grade, lotId: row.lot_id, locationId: row.location_id, crateId: row.crate_id, packFormat: row.pack_format };
  const meta = { receivedAt: row.received_at, deadline: row.deadline };
  if (row.crate_id) {
    const c = (await tx.query(`SELECT id, status, product_id, lot_id, grade, net_g::float8 net_g, max_g::float8 max_g, location_id FROM crates WHERE business_id=$1 AND id=$2 AND NOT deleted FOR UPDATE`, [a.businessId, row.crate_id]))[0];
    const fits = c && ['empty', 'occupied'].includes(c.status) && c.net_g + qty <= c.max_g && c.location_id === row.location_id && (c.net_g === 0 || (c.product_id === row.product_id && c.lot_id === row.lot_id && c.grade === row.grade));
    if (fits) {
      await addStock(tx, a, txId, 'REVERSAL', spec, meta, qty, cost, at);
      await tx.query(`UPDATE crates SET status='occupied', product_id=$3, lot_id=$4, grade=$5, net_g=net_g+$6, loaded_at=COALESCE(loaded_at,$7) WHERE business_id=$1 AND id=$2`, [a.businessId, c.id, row.product_id, row.lot_id, row.grade, qty, at]);
      await tx.query(`INSERT INTO crate_movements (business_id,crate_id,kind,to_location,product_id,lot_id,qty_g,note,at,user_id) VALUES ($1,$2,'load',$3,$4,$5,$6,'restored by void',$7,$8)`, [a.businessId, c.id, row.location_id, row.product_id, row.lot_id, qty, at, a.userId]);
      return;
    }
    spec.crateId = null;
  }
  await addStock(tx, a, txId, 'REVERSAL', spec, meta, qty, cost, at);
}
export async function audit(tx: Tx, a: Actor, action: string, detail: object) {
  await tx.query('INSERT INTO audit_logs (business_id,user_id,action,detail,at) VALUES ($1,$2,$3,$4,$5)', [a.businessId, a.userId, action, JSON.stringify(detail), Date.now()]);
}
/** Net quantity/cost per position created by the ledger rows of the given transactions. */
export async function ledgerOf(tx: Tx, a: Actor, txIds: string[], likePrefix: string | null, type: string) {
  return tx.query(`SELECT bucket_key, SUM(delta_qty_g)::float8 q, SUM(delta_cost_millimes)::float8 c FROM inventory_transactions WHERE business_id=$1 AND type=$2 AND (tx_id = ANY($3) OR ($4::text IS NOT NULL AND tx_id LIKE $4 || '%')) GROUP BY bucket_key ORDER BY bucket_key`, [a.businessId, type, txIds, likePrefix]);
}
