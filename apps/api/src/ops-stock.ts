import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import { lotDeadline, type Actor } from './inventory.js';
import { addStock, allocateStock, docNo, mustLocation, nextSeq, pickBuckets, posInt, split, takeFromBucket } from './stock.js';
import type { Op } from './ops.js';

const n = (v: unknown) => Number(v);
const crateOf = async (tx: Tx, a: Actor, id: unknown) => {
  const c = (await tx.query(`SELECT id, code, status, product_id, lot_id, grade, net_g::float8 net_g, max_g::float8 max_g, location_id, loaded_at::float8 loaded_at FROM crates WHERE business_id=$1 AND id=$2 AND NOT deleted FOR UPDATE`, [a.businessId, id]))[0];
  if (!c) throw new BusinessError('not_found', 'crate not found');
  return c;
};
const movement = (tx: Tx, a: Actor, crateId: string, kind: string, o: { from?: string | null; to?: string | null; productId?: string | null; lotId?: string | null; qty?: number; note?: string | null; at: number }) =>
  tx.query(`INSERT INTO crate_movements (business_id,crate_id,kind,from_location,to_location,product_id,lot_id,qty_g,note,at,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [a.businessId, crateId, kind, o.from ?? null, o.to ?? null, o.productId ?? null, o.lotId ?? null, o.qty ?? 0, o.note ?? null, o.at, a.userId]);

/** Cheap validation done BEFORE any stock is touched, so errors are precise and nothing is locked needlessly. */
export function checkCrateLoad(crate: any, s: { productId: string; lotId: string; grade?: string }, qty: number) {
  if (!['empty', 'occupied'].includes(crate.status)) throw new BusinessError('crate_unavailable', `crate ${crate.code} is ${crate.status}`);
  if (crate.net_g > 0 && (crate.product_id !== s.productId || crate.lot_id !== s.lotId || (s.grade && crate.grade !== s.grade))) throw new BusinessError('crate_mixed', `crate ${crate.code} already holds a different product, lot or grade`);
  if (crate.net_g + qty > crate.max_g) throw new BusinessError('crate_capacity', `crate ${crate.code} capacity ${crate.max_g} g would be exceeded`);
}
/** Put stock into one crate. A crate holds a single product/lot/grade and can never exceed its capacity. */
export async function putInCrate(tx: Tx, a: Actor, txId: string, type: string, crate: any, s: { productId: string; lotId: string; grade: string }, qty: number, cost: number, meta: { receivedAt: number; deadline: number | null }, locationId: string | null, at: number) {
  checkCrateLoad(crate, s, qty);
  const loc = crate.location_id ?? locationId;
  if (!loc) throw new BusinessError('missing_field', `crate ${crate.code} has no location: pass locationId`);
  if (crate.location_id && locationId && crate.location_id !== locationId && crate.net_g > 0) throw new BusinessError('crate_location', `crate ${crate.code} is stored at another location`);
  await addStock(tx, a, txId, type, { productId: s.productId, grade: s.grade, lotId: s.lotId, locationId: loc, crateId: crate.id }, meta, qty, cost, at);
  await tx.query(`UPDATE crates SET status='occupied', product_id=$3, lot_id=$4, grade=$5, net_g=net_g+$6, location_id=$7, loaded_at=COALESCE(loaded_at,$8) WHERE business_id=$1 AND id=$2`,
    [a.businessId, crate.id, s.productId, s.lotId, s.grade, qty, loc, at]);
  await movement(tx, a, crate.id, 'load', { to: loc, productId: s.productId, lotId: s.lotId, qty, at });
}

export const STOCK_OPS: Record<string, Op> = {
  /** Reception & quality inspection of a purchase lot; optionally straight into crates. */
  'reception.record': { perm: 'reception.write', run: async (tx, a, p, opId) => {
    const received = posInt(p.receivedG, 'receivedG'), accepted = posInt(p.acceptedG, 'acceptedG', true), rejected = posInt(p.rejectedG ?? 0, 'rejectedG', true), damaged = posInt(p.damagedG ?? 0, 'damagedG', true);
    if (accepted + rejected + damaged !== received) throw new BusinessError('mass_balance', 'accepted + rejected + damaged must equal received');
    const lot = (await tx.query(`SELECT id, product_id, gross_qty_g::float8 gross, received_qty_g::float8 rec, allocated_cost_millimes::float8 alloc, unit_price_millimes::float8 price, expenses_millimes::float8 exp FROM purchase_lots WHERE business_id=$1 AND id=$2 FOR UPDATE`, [a.businessId, p.lotId]))[0];
    if (!lot) throw new BusinessError('unknown_lot', 'purchase lot not found', 'conflict');
    if (lot.rec + received > lot.gross) throw new BusinessError('over_receipt', `only ${Math.max(0, lot.gross - lot.rec)} g of this purchase is still expected; correct the purchase quantity first if more really arrived`, 'conflict');
    const grade = p.grade ?? 'A'; const at = n(p.inspectedAt ?? Date.now());
    const totalCost = Math.round((lot.gross * lot.price) / 1000) + lot.exp;
    // This delivery carries its share of the purchase cost; rejected/damaged kilos are absorbed by the accepted ones (true landed cost).
    const full = lot.rec + received >= lot.gross;
    const share = full ? totalCost - lot.alloc : Math.min(totalCost - lot.alloc, Math.round((totalCost * received) / Math.max(lot.gross, lot.rec + received)));
    let location: string | null = null;
    if (accepted > 0) {
      if (Array.isArray(p.crates) && p.crates.length) {
        const parts = p.crates.map((c: any) => posInt(c.qtyG, 'crate qtyG'));
        if (parts.reduce((x: number, y: number) => x + y, 0) !== accepted) throw new BusinessError('mass_balance', 'crate quantities must add up to the accepted quantity');
        const costs = split(share, parts); const deadline = await lotDeadline(tx, a, lot.id, at);
        for (const [i, c] of p.crates.entries()) await putInCrate(tx, a, opId, 'RECEPTION', await crateOf(tx, a, c.crateId), { productId: lot.product_id, lotId: lot.id, grade }, parts[i], costs[i], { receivedAt: at, deadline }, p.locationId ?? null, at);
        location = p.locationId ?? null;
      } else {
        location = await mustLocation(tx, a, p.locationId);
        await addStock(tx, a, opId, 'RECEPTION', { productId: lot.product_id, grade, lotId: lot.id, locationId: location }, { receivedAt: at, deadline: await lotDeadline(tx, a, lot.id, at) }, accepted, share, at);
      }
    }
    const id = opId;   // record id = ledger transaction id, so a later void can find exactly what this reception booked
    await tx.query(`INSERT INTO receptions (id,business_id,lot_id,received_g,measured_g,crates_count,avg_crate_g,accepted_g,rejected_g,damaged_g,grade,location_id,cost_allocated_millimes,inspected_at,notes,user_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [id, a.businessId, lot.id, received, p.measuredG ?? null, p.cratesCount ?? null, p.cratesCount ? Math.round(received / p.cratesCount) : null, accepted, rejected, damaged, grade, location, share, at, p.notes ?? null, a.userId]);
    await tx.query(`UPDATE purchase_lots SET received_qty_g=received_qty_g+$3, accepted_qty_g=COALESCE(accepted_qty_g,0)+$4, rejected_qty_g=COALESCE(rejected_qty_g,0)+$5, damaged_qty_g=COALESCE(damaged_qty_g,0)+$6, allocated_cost_millimes=allocated_cost_millimes+$7 WHERE business_id=$1 AND id=$2`,
      [a.businessId, lot.id, received, accepted, rejected, damaged, share]);
    return { receptionId: id, costAllocatedMillimes: share, costPerKgMillimes: accepted ? Math.round((share * 1000) / accepted) : null };
  } },

  'crate.create': { perm: 'crates.write', run: async (tx, a, p, _id, c) => {
    const count = posInt(p.count ?? 1, 'count'); if (count > 200) throw new BusinessError('invalid_value', 'at most 200 crates per request');
    const type = (await tx.query('SELECT id, max_g::float8 max_g FROM crate_types WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.typeId]))[0];
    if (!type) throw new BusinessError('invalid_reference', 'crate type not found');
    if (p.locationId) await mustLocation(tx, a, p.locationId);
    const out: { id: string; code: string }[] = [];
    for (let k = 0; k < count; k++) {
      const seq = await nextSeq(tx, a.businessId, 'crate', 0); const code = `CRATE-${String(seq).padStart(6, '0')}`; const id = crypto.randomUUID();
      await tx.query(`INSERT INTO crates (id,business_id,code,type_id,max_g,location_id) VALUES ($1,$2,$3,$4,$5,$6)`, [id, a.businessId, code, type.id, p.maxG ? posInt(p.maxG, 'maxG') : type.max_g, p.locationId ?? null]);
      await movement(tx, a, id, 'created', { to: p.locationId ?? null, at: c.now() }); out.push({ id, code });
    }
    return { crates: out };
  } },

  /** Load loose stock into a crate (moves cost with it). */
  'crate.load': { perm: 'crates.write', run: async (tx, a, p, opId, c) => {
    const crate = await crateOf(tx, a, p.crateId); const qty = posInt(p.qtyG, 'qtyG'); const at = p.at ?? c.now();
    if (!p.lotId || !p.productId) throw new BusinessError('missing_field', 'productId and lotId are required');
    checkCrateLoad(crate, { productId: p.productId, lotId: p.lotId, grade: p.grade }, qty);
    const from = p.fromLocationId ?? crate.location_id; if (!from) throw new BusinessError('missing_field', 'fromLocationId required');
    const taken = await allocateStock(tx, a, opId, 'TRANSFER_OUT', { productId: p.productId, lotId: p.lotId, grade: p.grade, locationId: from, looseOnly: true }, qty, at, p.strategy);
    const grades = new Set(taken.map((t) => t.grade)); if (grades.size > 1) throw new BusinessError('crate_mixed', 'a crate holds one grade: specify grade');
    const cost = taken.reduce((s, t) => s + t.cost, 0); const first = taken[0];
    await putInCrate(tx, a, `${opId}:in`, 'TRANSFER_IN', crate, { productId: p.productId, lotId: p.lotId, grade: first.grade }, qty, cost, { receivedAt: Math.min(...taken.map((t) => t.receivedAt)), deadline: first.deadline }, from, at);
    return { crateId: crate.id, loadedG: qty, costMillimes: cost };
  } },

  /** Unload a crate back to loose stock (same location, or a new one). */
  'crate.unload': { perm: 'crates.write', run: async (tx, a, p, opId, c) => {
    const crate = await crateOf(tx, a, p.crateId); const at = p.at ?? c.now();
    if (crate.net_g <= 0) throw new BusinessError('crate_empty', `crate ${crate.code} is empty`);
    const qty = p.qtyG === undefined ? crate.net_g : posInt(p.qtyG, 'qtyG'); if (qty > crate.net_g) throw new BusinessError('insufficient_stock', 'more than the crate holds', 'conflict');
    const to = p.toLocationId ? await mustLocation(tx, a, p.toLocationId) : crate.location_id;
    const rows = await pickBuckets(tx, a, { productId: crate.product_id, lotId: crate.lot_id, grade: crate.grade, locationId: crate.location_id }, 'FIFO');
    const row = rows.find((r: any) => r.crate_id === crate.id); if (!row) throw new BusinessError('integrity', 'crate has no matching stock position');
    const t = await takeFromBucket(tx, a, opId, 'TRANSFER_OUT', row, qty, at, true);
    await addStock(tx, a, `${opId}:in`, 'TRANSFER_IN', { productId: t.productId, grade: t.grade, lotId: t.lotId, locationId: to, packFormat: t.packFormat }, { receivedAt: t.receivedAt, deadline: t.deadline }, t.qty, t.cost, at);
    await movement(tx, a, crate.id, 'unload', { from: crate.location_id, to, productId: t.productId, lotId: t.lotId, qty, at });
    return { crateId: crate.id, unloadedG: qty };
  } },

  'crate.transfer': { perm: 'crates.write', run: async (tx, a, p, opId, c) => {
    const crate = await crateOf(tx, a, p.crateId); const at = p.at ?? c.now(); const to = await mustLocation(tx, a, p.toLocationId);
    if (crate.location_id === to) throw new BusinessError('same_location', 'crate is already there');
    if (['lost', 'damaged'].includes(crate.status)) throw new BusinessError('crate_unavailable', `crate ${crate.code} is ${crate.status}`);
    if (crate.net_g > 0) {
      const row = (await pickBuckets(tx, a, { productId: crate.product_id, lotId: crate.lot_id, grade: crate.grade, locationId: crate.location_id }, 'FIFO')).find((r: any) => r.crate_id === crate.id);
      if (!row) throw new BusinessError('integrity', 'crate has no matching stock position');
      const qtyBefore = row.qty; const t = await takeFromBucket(tx, a, opId, 'TRANSFER_OUT', row, qtyBefore, at, true);
      await addStock(tx, a, `${opId}:in`, 'TRANSFER_IN', { productId: t.productId, grade: t.grade, lotId: t.lotId, locationId: to, crateId: crate.id }, { receivedAt: t.receivedAt, deadline: t.deadline }, t.qty, t.cost, at);
      // takeFromBucket emptied the crate record while moving; restore its contents at the new place
      await tx.query(`UPDATE crates SET status='occupied', product_id=$3, lot_id=$4, grade=$5, net_g=$6, loaded_at=$7 WHERE business_id=$1 AND id=$2`, [a.businessId, crate.id, crate.product_id, crate.lot_id, crate.grade, qtyBefore, crate.loaded_at ?? at]);
    }
    await tx.query('UPDATE crates SET location_id=$3 WHERE business_id=$1 AND id=$2', [a.businessId, crate.id, to]);
    await movement(tx, a, crate.id, 'transfer', { from: crate.location_id, to, productId: crate.product_id, lotId: crate.lot_id, qty: crate.net_g, at });
    return { crateId: crate.id, to };
  } },

  /** empty | reserved | cleaning | maintenance | damaged | lost. Occupied crates must be emptied or written off first. */
  'crate.status': { perm: 'crates.write', run: async (tx, a, p, opId, c) => {
    const crate = await crateOf(tx, a, p.crateId); const at = p.at ?? c.now(); const st = String(p.status);
    if (!['empty', 'reserved', 'cleaning', 'maintenance', 'damaged', 'lost'].includes(st)) throw new BusinessError('invalid_value', 'unsupported status');
    if (crate.net_g > 0 && st !== 'reserved') {
      if (!(p.writeOff === true && ['damaged', 'lost'].includes(st))) throw new BusinessError('crate_not_empty', `crate ${crate.code} still holds stock: unload it first${['damaged', 'lost'].includes(st) ? ' or set writeOff:true' : ''}`);
      const row = (await pickBuckets(tx, a, { productId: crate.product_id, lotId: crate.lot_id, grade: crate.grade, locationId: crate.location_id }, 'FIFO')).find((r: any) => r.crate_id === crate.id);
      if (row) await takeFromBucket(tx, a, opId, st === 'lost' ? 'LOSS' : 'DAMAGE', row, row.qty, at);
    }
    await tx.query('UPDATE crates SET status=$3, notes=COALESCE($4,notes) WHERE business_id=$1 AND id=$2', [a.businessId, crate.id, st, p.note ?? null]);
    await movement(tx, a, crate.id, st === 'cleaning' ? 'cleaning' : `status:${st}`, { from: crate.location_id, qty: crate.net_g, note: p.note ?? null, at });
    return { crateId: crate.id, crateStatus: st };
  } },
  'crate.cleaned': { perm: 'crates.write', run: async (tx, a, p, _id, c) => {
    const crate = await crateOf(tx, a, p.crateId);
    if (crate.net_g > 0) throw new BusinessError('crate_not_empty', 'cannot clean an occupied crate');
    await tx.query(`UPDATE crates SET status='empty' WHERE business_id=$1 AND id=$2`, [a.businessId, crate.id]);
    await movement(tx, a, crate.id, 'cleaned', { at: p.at ?? c.now(), note: p.note ?? null });
    return { crateId: crate.id };
  } },
};
void docNo;
