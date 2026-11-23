import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import type { Actor } from './inventory.js';
import { audit, ledgerOf, lockBucket, posInt, restoreToBucket, takeFromBucket } from './stock.js';
import { insertLines, orderMoney, orderTotal, prepareOrder } from './ops-sales.js';
import type { Op } from './ops.js';

const n = (v: unknown) => Number(v);
const num = async (tx: Tx, sql: string, p: unknown[]) => Number((await tx.query(sql, p))[0]?.v ?? 0);

/** Remove exactly what a ledger transaction booked. Refuses (and changes nothing) if that stock has been used since. */
async function reverseAdditions(tx: Tx, a: Actor, rows: any[], txId: string, at: number) {
  for (const r of rows) {
    if (r.q <= 0) continue;
    const row = await lockBucket(tx, a, r.bucket_key);
    if (!row || row.qty < r.q) throw new BusinessError('stock_already_used', 'this stock has already been moved, processed or sold: undo those steps first', 'conflict');
    await takeFromBucket(tx, a, txId, 'REVERSAL', row, r.q, at, true, r.c);
  }
}
async function restoreRemovals(tx: Tx, a: Actor, rows: any[], txId: string, at: number) {
  for (const r of rows) if (r.q < 0) await restoreToBucket(tx, a, txId, r.bucket_key, -r.q, -r.c, at);
}

export const EDIT_OPS: Record<string, Op> = {
  /* ---------------- purchases ---------------- */
  'purchase.update': { perm: 'purchase.write', run: async (tx, a, p) => {
    const lot = (await tx.query('SELECT id, product_id, received_qty_g::float8 rec FROM purchase_lots WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.lotId]))[0];
    if (!lot) throw new BusinessError('unknown_lot', 'purchase lot not found', 'conflict');
    const sets: string[] = []; const vals: unknown[] = [a.businessId, p.lotId]; const set = (c: string, v: unknown) => { vals.push(v); sets.push(`${c}=$${vals.length}`); };
    if (p.supplierId !== undefined) { if (p.supplierId && !(await tx.query('SELECT 1 FROM suppliers WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.supplierId])).length) throw new BusinessError('invalid_reference', 'supplier not found'); set('supplier_id', p.supplierId || null); }
    if (p.notes !== undefined) set('notes', p.notes || null);
    if (p.maxStorageDays !== undefined) set('max_storage_days', p.maxStorageDays === null ? null : posInt(p.maxStorageDays, 'maxStorageDays'));
    if (p.purchasedAt !== undefined) set('purchased_at', posInt(p.purchasedAt, 'purchasedAt', true));
    const costFields = ['productId', 'grossQtyG', 'unitPriceMillimes', 'currency', 'fxRate', 'transportMillimes', 'loadingMillimes', 'unloadingMillimes', 'commissionMillimes', 'otherMillimes'];
    if (costFields.some((k) => p[k] !== undefined)) {
      if (lot.rec > 0) throw new BusinessError('has_receptions', 'goods were already received: undo the reception before changing quantity, price or expenses', 'conflict');
      const cur = (await tx.query('SELECT product_id, gross_qty_g::float8 g, orig_unit_price_millimes::float8 op, currency, fx_rate::float8 fx, transport_millimes::float8 t, loading_millimes::float8 l, unloading_millimes::float8 u, commission_millimes::float8 c, other_millimes::float8 o FROM purchase_lots WHERE business_id=$1 AND id=$2', [a.businessId, p.lotId]))[0];
      const g = p.grossQtyG !== undefined ? posInt(p.grossQtyG, 'grossQtyG') : cur.g, price = p.unitPriceMillimes !== undefined ? posInt(p.unitPriceMillimes, 'unitPriceMillimes', true) : cur.op;
      const currency = p.currency ?? cur.currency, fx = p.fxRate !== undefined ? n(p.fxRate) : cur.fx; if (!['TND', 'EUR', 'USD', 'SAR', 'GBP'].includes(currency) || !(fx > 0)) throw new BusinessError('invalid_currency', 'unsupported currency or rate');
      const ex = { t: p.transportMillimes !== undefined ? posInt(p.transportMillimes, 'transport', true) : cur.t, l: p.loadingMillimes !== undefined ? posInt(p.loadingMillimes, 'loading', true) : cur.l, u: p.unloadingMillimes !== undefined ? posInt(p.unloadingMillimes, 'unloading', true) : cur.u, c: p.commissionMillimes !== undefined ? posInt(p.commissionMillimes, 'commission', true) : cur.c, o: p.otherMillimes !== undefined ? posInt(p.otherMillimes, 'other', true) : cur.o };
      if (p.productId !== undefined) { if (!(await tx.query('SELECT 1 FROM products WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.productId])).length) throw new BusinessError('invalid_reference', 'product not found'); set('product_id', p.productId); }
      const base = Math.round(price * fx); const goods = Math.round((g * base) / 1000);
      const paid = await num(tx, `SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM payments WHERE business_id=$1 AND ref_type='lot' AND ref_id=$2`, [a.businessId, p.lotId]); if (paid > goods) throw new BusinessError('overpayment', `payments already made (${paid}) exceed the new amount owed (${goods})`);
      set('gross_qty_g', g); set('unit_price_millimes', base); set('orig_unit_price_millimes', price); set('currency', currency); set('fx_rate', fx); set('transport_millimes', ex.t); set('loading_millimes', ex.l); set('unloading_millimes', ex.u); set('commission_millimes', ex.c); set('other_millimes', ex.o); set('expenses_millimes', ex.t + ex.l + ex.u + ex.c + ex.o);
    }
    if (!sets.length) throw new BusinessError('nothing_to_update', 'no changes supplied');
    await tx.query(`UPDATE purchase_lots SET ${sets.join(',')} WHERE business_id=$1 AND id=$2`, vals); await audit(tx, a, 'purchase.updated', { lotId: p.lotId });
    return { lotId: p.lotId };
  } },
  'purchase.delete': { perm: 'purchase.write', run: async (tx, a, p) => {
    const lot = (await tx.query('SELECT lot_number FROM purchase_lots WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.lotId]))[0]; if (!lot) throw new BusinessError('not_found', 'purchase lot not found');
    if ((await tx.query('SELECT 1 FROM receptions WHERE business_id=$1 AND lot_id=$2 UNION ALL SELECT 1 FROM inventory_transactions WHERE business_id=$1 AND lot_id=$2 LIMIT 1', [a.businessId, p.lotId])).length) throw new BusinessError('has_receptions', 'goods from this purchase were received: undo the reception first', 'conflict');
    if ((await tx.query(`SELECT 1 FROM payments WHERE business_id=$1 AND ref_type='lot' AND ref_id=$2 LIMIT 1`, [a.businessId, p.lotId])).length) throw new BusinessError('in_use', 'delete the payments for this purchase first', 'conflict');
    await tx.query('DELETE FROM purchase_lots WHERE business_id=$1 AND id=$2', [a.businessId, p.lotId]); await audit(tx, a, 'purchase.deleted', { lot: lot.lot_number }); return { lotId: p.lotId };
  } },

  /* ---------------- reception ---------------- */
  /** Undo a reception: removes the stock and cost it booked. Only possible while that stock is untouched. */
  'reception.void': { perm: 'reception.write', run: async (tx, a, p, opId, c) => {
    const r = (await tx.query('SELECT id, lot_id, received_g::float8 rec, accepted_g::float8 acc, rejected_g::float8 rej, damaged_g::float8 dam, cost_allocated_millimes::float8 cost FROM receptions WHERE business_id=$1 AND id=$2', [a.businessId, p.receptionId]))[0];
    if (!r) throw new BusinessError('not_found', 'reception not found'); const at = c.now();
    await tx.query('SELECT 1 FROM purchase_lots WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, r.lot_id]);
    if ((await tx.query(`SELECT 1 FROM inventory_transactions WHERE business_id=$1 AND lot_id=$2 AND type NOT IN ('RECEPTION','REVERSAL') LIMIT 1`, [a.businessId, r.lot_id])).length) throw new BusinessError('stock_already_used', 'stock from this lot was already moved, processed or sold: undo those steps first', 'conflict');
    await reverseAdditions(tx, a, await ledgerOf(tx, a, [r.id], null, 'RECEPTION'), `${opId}:rev`, at);
    await tx.query(`UPDATE purchase_lots SET received_qty_g=received_qty_g-$3, accepted_qty_g=COALESCE(accepted_qty_g,0)-$4, rejected_qty_g=COALESCE(rejected_qty_g,0)-$5, damaged_qty_g=COALESCE(damaged_qty_g,0)-$6, allocated_cost_millimes=allocated_cost_millimes-$7 WHERE business_id=$1 AND id=$2`, [a.businessId, r.lot_id, r.rec, r.acc, r.rej, r.dam, r.cost]);
    await tx.query('DELETE FROM receptions WHERE business_id=$1 AND id=$2', [a.businessId, r.id]); await audit(tx, a, 'reception.voided', { receptionId: r.id, lotId: r.lot_id });
    return { receptionId: r.id, lotId: r.lot_id };
  } },

  /* ---------------- processing / packaging ---------------- */
  'processing.void': { perm: 'processing.write', run: async (tx, a, p, opId, c) => {
    const o = (await tx.query('SELECT id, op_no FROM processing_ops WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.opId]))[0]; if (!o) throw new BusinessError('not_found', 'processing record not found'); const at = c.now();
    await reverseAdditions(tx, a, await ledgerOf(tx, a, [`${o.id}:out`], null, 'PROCESS_OUT'), `${opId}:rev`, at);
    await restoreRemovals(tx, a, await ledgerOf(tx, a, [], o.id + ':i', 'PROCESS_IN'), `${opId}:rst`, at);
    await tx.query('DELETE FROM processing_lines WHERE business_id=$1 AND op_id=$2', [a.businessId, o.id]); await tx.query('DELETE FROM processing_ops WHERE business_id=$1 AND id=$2', [a.businessId, o.id]);
    await audit(tx, a, 'processing.voided', { opNo: o.op_no }); return { opId: o.id };
  } },
  'packaging.void': { perm: 'packaging.write', run: async (tx, a, p, opId, c) => {
    const o = (await tx.query('SELECT id, op_no FROM packaging_ops WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.opId]))[0]; if (!o) throw new BusinessError('not_found', 'packaging record not found'); const at = c.now();
    await reverseAdditions(tx, a, await ledgerOf(tx, a, [`${o.id}:o`], null, 'PACK_OUT'), `${opId}:rev`, at);
    await restoreRemovals(tx, a, await ledgerOf(tx, a, [`${o.id}:i`], null, 'PACK_IN'), `${opId}:rst`, at);
    await tx.query('DELETE FROM packaging_lines WHERE business_id=$1 AND op_id=$2', [a.businessId, o.id]); await tx.query('DELETE FROM packaging_ops WHERE business_id=$1 AND id=$2', [a.businessId, o.id]);
    await audit(tx, a, 'packaging.voided', { opNo: o.op_no }); return { opId: o.id };
  } },

  /* ---------------- sales ---------------- */
  /** Edit an order that has not been delivered or invoiced; once goods left, only the notes can change. */
  'sales.update': { perm: 'sales.write', run: async (tx, a, p) => {
    const o = (await tx.query('SELECT id, status FROM sales_orders WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.orderId]))[0]; if (!o) throw new BusinessError('not_found', 'order not found');
    if (o.status === 'cancelled') throw new BusinessError('invalid_state', 'a cancelled order cannot be edited');
    const delivered = await num(tx, 'SELECT COUNT(*)::float8 v FROM deliveries WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id]); const invoiced = await num(tx, 'SELECT COUNT(*)::float8 v FROM invoices WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id]);
    if (p.lines === undefined) { await tx.query('UPDATE sales_orders SET notes=$3 WHERE business_id=$1 AND id=$2', [a.businessId, o.id, p.notes ?? null]); return { orderId: o.id }; }
    if (delivered > 0) throw new BusinessError('has_deliveries', 'goods were already delivered: void the delivery first (only notes can change)', 'conflict');
    if (invoiced > 0) throw new BusinessError('has_invoice', 'an invoice exists: void it first', 'conflict');
    const q = await prepareOrder(tx, a, p); const total = q.goods - q.discount + q.transport + q.other;
    const paid = await num(tx, `SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM payments WHERE business_id=$1 AND ref_type='order' AND ref_id=$2`, [a.businessId, o.id]); if (paid > total) throw new BusinessError('overpayment', `payments already taken (${paid}) exceed the new total (${total})`);
    await tx.query(`UPDATE sales_orders SET customer_id=$3, kind=$4, scope=$5, currency=$6, fx_rate=$7, discount_millimes=$8, transport_millimes=$9, other_millimes=$10, notes=$11 WHERE business_id=$1 AND id=$2`, [a.businessId, o.id, p.customerId, q.kind, q.scope, q.currency, q.fx, q.discount, q.transport, q.other, p.notes ?? null]);
    await tx.query('DELETE FROM sales_lines WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id]); await insertLines(tx, a, o.id, q.lines);
    return { orderId: o.id, totalMillimes: total };
  } },
  'sales.delete': { perm: 'sales.write', run: async (tx, a, p) => {
    const o = (await tx.query('SELECT id, order_no FROM sales_orders WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.orderId]))[0]; if (!o) throw new BusinessError('not_found', 'order not found');
    if (await num(tx, 'SELECT COUNT(*)::float8 v FROM deliveries WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id])) throw new BusinessError('has_deliveries', 'goods were delivered: void the deliveries first', 'conflict');
    if (await num(tx, `SELECT COUNT(*)::float8 v FROM payments WHERE business_id=$1 AND ref_type='order' AND ref_id=$2`, [a.businessId, o.id])) throw new BusinessError('has_payments', 'delete the payments first', 'conflict');
    if (await num(tx, 'SELECT COUNT(*)::float8 v FROM invoices WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id])) throw new BusinessError('has_invoice', 'void the invoice first', 'conflict');
    await tx.query('DELETE FROM sales_lines WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id]); await tx.query('DELETE FROM sales_orders WHERE business_id=$1 AND id=$2', [a.businessId, o.id]); await audit(tx, a, 'sales.deleted', { order: o.order_no });
    return { orderId: o.id };
  } },
  /** Undo a delivery: the exact kilos and cost go back to the lots they came from, and the order is reopened. */
  'delivery.void': { perm: 'stock.dispatch', run: async (tx, a, p, opId, c) => {
    const d = (await tx.query('SELECT id, order_id, delivery_no FROM deliveries WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.deliveryId]))[0]; if (!d) throw new BusinessError('not_found', 'delivery not found'); const at = c.now();
    const legs = await tx.query('SELECT line_id, bucket_key, SUM(qty_g)::float8 q, SUM(cost_millimes)::float8 c FROM delivery_legs WHERE business_id=$1 AND delivery_id=$2 GROUP BY line_id, bucket_key ORDER BY bucket_key', [a.businessId, d.id]);
    const byBucket = new Map<string, { q: number; c: number }>(); for (const l of legs) { const x = byBucket.get(l.bucket_key) ?? { q: 0, c: 0 }; x.q += l.q; x.c += l.c; byBucket.set(l.bucket_key, x); }
    for (const [key, v] of byBucket) await restoreToBucket(tx, a, `${opId}:rst`, key, v.q, v.c, at);
    const perLine = new Map<string, number>(); for (const l of legs) perLine.set(l.line_id, (perLine.get(l.line_id) ?? 0) + l.q);
    for (const [lineId, q] of perLine) await tx.query('UPDATE sales_lines SET delivered_g=delivered_g-$3 WHERE business_id=$1 AND id=$2', [a.businessId, lineId, q]);
    await tx.query('DELETE FROM delivery_legs WHERE business_id=$1 AND delivery_id=$2', [a.businessId, d.id]); await tx.query('DELETE FROM deliveries WHERE business_id=$1 AND id=$2', [a.businessId, d.id]);
    await tx.query(`UPDATE sales_orders SET status='confirmed' WHERE business_id=$1 AND id=$2 AND status='closed'`, [a.businessId, d.order_id]); await audit(tx, a, 'delivery.voided', { delivery: d.delivery_no });
    return { deliveryId: d.id, orderId: d.order_id };
  } },
  'invoice.void': { perm: 'sales.write', run: async (tx, a, p) => {
    const r = await tx.query('DELETE FROM invoices WHERE business_id=$1 AND order_id=$2 RETURNING invoice_no', [a.businessId, p.orderId]); if (!r.length) throw new BusinessError('not_found', 'this order has no invoice');
    await audit(tx, a, 'invoice.voided', { invoice: r[0].invoice_no }); return { orderId: p.orderId };
  } },

  /* ---------------- payments ---------------- */
  'payment.update': { perm: (p) => (p.refType === 'lot' ? 'purchase.write' : 'sales.write'), run: async (tx, a, p) => {
    const pay = (await tx.query('SELECT id, ref_type, ref_id, amount_millimes::float8 amt FROM payments WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.paymentId]))[0]; if (!pay) throw new BusinessError('not_found', 'payment not found');
    const currency = p.currency ?? undefined, fx = p.fxRate !== undefined ? n(p.fxRate) : undefined; if (fx !== undefined && !(fx > 0)) throw new BusinessError('invalid_currency', 'rate must be positive');
    const cur = (await tx.query('SELECT currency, fx_rate::float8 fx, orig_amount_millimes::float8 orig FROM payments WHERE business_id=$1 AND id=$2', [a.businessId, pay.id]))[0];
    const orig = p.amountMillimes !== undefined ? posInt(p.amountMillimes, 'amountMillimes') : cur.orig, rate = fx ?? cur.fx, base = Math.round(orig * rate);
    const limit = pay.ref_type === 'lot' ? await num(tx, 'SELECT ROUND(gross_qty_g::numeric*unit_price_millimes/1000)::float8 v FROM purchase_lots WHERE business_id=$1 AND id=$2', [a.businessId, pay.ref_id])
      : await (async () => { const m = await orderMoney(tx, a, pay.ref_id); return m ? orderTotal(m) : 0; })();
    const others = await num(tx, `SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM payments WHERE business_id=$1 AND ref_type=$2 AND ref_id=$3 AND id<>$4`, [a.businessId, pay.ref_type, pay.ref_id, pay.id]);
    if (others + base > limit) throw new BusinessError('overpayment', `payment exceeds the outstanding ${limit - others}`);
    await tx.query(`UPDATE payments SET amount_millimes=$3, orig_amount_millimes=$4, fx_rate=$5, currency=COALESCE($6,currency), method=COALESCE($7,method), paid_at=COALESCE($8,paid_at), note=COALESCE($9,note) WHERE business_id=$1 AND id=$2`, [a.businessId, pay.id, base, orig, rate, currency ?? null, p.method ?? null, p.paidAt !== undefined ? posInt(p.paidAt, 'paidAt', true) : null, p.note ?? null]);
    await audit(tx, a, 'payment.updated', { id: pay.id }); return { paymentId: pay.id };
  } },
  'payment.void': { perm: (p) => (p.refType === 'lot' ? 'purchase.write' : 'sales.write'), run: async (tx, a, p) => {
    const r = await tx.query('DELETE FROM payments WHERE business_id=$1 AND id=$2 RETURNING ref_type, amount_millimes::float8 amt', [a.businessId, p.paymentId]); if (!r.length) throw new BusinessError('not_found', 'payment not found');
    await audit(tx, a, 'payment.voided', { id: p.paymentId, amount: r[0].amt }); return { paymentId: p.paymentId };
  } },

  /* ---------------- crates ---------------- */
  'crate.update': { perm: 'crates.write', run: async (tx, a, p) => {
    const c = (await tx.query('SELECT id, net_g::float8 net FROM crates WHERE business_id=$1 AND id=$2 AND NOT deleted FOR UPDATE', [a.businessId, p.crateId]))[0]; if (!c) throw new BusinessError('not_found', 'crate not found');
    const sets: string[] = []; const vals: unknown[] = [a.businessId, c.id]; const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if (p.maxG !== undefined) { const m = posInt(p.maxG, 'maxG'); if (m < c.net) throw new BusinessError('crate_capacity', 'capacity cannot be lower than the current contents'); set('max_g', m); }
    if (p.typeId !== undefined) { if (!(await tx.query('SELECT 1 FROM crate_types WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.typeId])).length) throw new BusinessError('invalid_reference', 'crate type not found'); set('type_id', p.typeId); }
    if (p.notes !== undefined) set('notes', p.notes || null);
    if (!sets.length) throw new BusinessError('nothing_to_update', 'no changes supplied'); await tx.query(`UPDATE crates SET ${sets.join(',')} WHERE business_id=$1 AND id=$2`, vals); return { crateId: c.id };
  } },
  'crate.delete': { perm: 'crates.write', run: async (tx, a, p) => {
    const c = (await tx.query('SELECT id, code, net_g::float8 net FROM crates WHERE business_id=$1 AND id=$2 AND NOT deleted FOR UPDATE', [a.businessId, p.crateId]))[0]; if (!c) throw new BusinessError('not_found', 'crate not found');
    if (c.net > 0) throw new BusinessError('crate_not_empty', `crate ${c.code} still holds stock: unload it first`, 'conflict');
    await tx.query('UPDATE crates SET deleted=true, location_id=NULL WHERE business_id=$1 AND id=$2', [a.businessId, c.id]); await audit(tx, a, 'crate.deleted', { code: c.code }); return { crateId: c.id };
  } },
};
