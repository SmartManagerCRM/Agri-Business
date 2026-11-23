import type { Tx } from './db.js';
import { BusinessError } from './errors.js';
import type { Actor } from './inventory.js';
import { allocateStock, docNo, nextSeq, posInt, yearOf } from './stock.js';
import type { Op } from './ops.js';

const n = (v: unknown) => Number(v);
const CUR = ['TND', 'EUR', 'USD', 'SAR', 'GBP'];
export const LINE_AMT = 'ROUND(l.qty_g::numeric * l.unit_price_millimes / 1000)';
export const DELIV_AMT = 'ROUND(l.delivered_g::numeric * l.unit_price_millimes / 1000)';
export const PACK_RE = /^(bulk|\d+g)$/;

/** Order money, all in base currency millimes. */
export interface OrderMoney { goods: number; delivered: number; discount: number; transport: number; other: number }
export const orderTotal = (m: OrderMoney) => m.goods - m.discount + m.transport + m.other;
/** Revenue is recognised on delivery; order-level discount and charges follow the delivered share. */
export function recognisedRevenue(m: OrderMoney): number {
  if (m.goods <= 0 || m.delivered <= 0) return 0;
  const share = m.delivered / m.goods;
  return m.delivered - Math.round(m.discount * share) + Math.round((m.transport + m.other) * share);
}
export async function orderMoney(tx: Tx, a: Actor, orderId: string, lock = false): Promise<(OrderMoney & { status: string; customerId: string }) | null> {
  const r = (await tx.query(`SELECT o.status, o.customer_id, o.discount_millimes::float8 d, o.transport_millimes::float8 t, o.other_millimes::float8 x,
      COALESCE(SUM(${LINE_AMT}),0)::float8 goods, COALESCE(SUM(${DELIV_AMT}),0)::float8 delivered
    FROM sales_orders o LEFT JOIN sales_lines l ON l.business_id=o.business_id AND l.order_id=o.id WHERE o.business_id=$1 AND o.id=$2 GROUP BY o.id ${lock ? '' : ''}`, [a.businessId, orderId]))[0];
  return r ? { goods: r.goods, delivered: r.delivered, discount: r.d, transport: r.t, other: r.x, status: r.status, customerId: r.customer_id } : null;
}
const lockOrder = async (tx: Tx, a: Actor, id: unknown) => {
  const r = (await tx.query('SELECT id, status FROM sales_orders WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, id]))[0];
  if (!r) throw new BusinessError('not_found', 'order not found'); return r as { id: string; status: string };
};
function currencyOf(p: any) {
  const currency = p.currency ?? 'TND', fx = p.fxRate === undefined ? 1 : n(p.fxRate);
  if (!CUR.includes(currency) || !(fx > 0)) throw new BusinessError('invalid_currency', 'unsupported currency or non-positive rate');
  return { currency, fx };
}


/** Validates an order payload (header + lines) and returns everything in base-currency millimes. Shared by create and edit. */
export async function prepareOrder(tx: Tx, a: Actor, p: any) {
  const { currency, fx } = currencyOf(p);
  if (!(await tx.query('SELECT 1 FROM customers WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.customerId])).length) throw new BusinessError('invalid_reference', 'customer not found in this business');
  if (!Array.isArray(p.lines) || !p.lines.length) throw new BusinessError('missing_field', 'an order needs at least one line');
  const kind = p.kind ?? 'wholesale', scope = p.scope ?? 'local';
  if (!['wholesale', 'retail'].includes(kind) || !['local', 'export'].includes(scope)) throw new BusinessError('invalid_value', 'invalid kind or scope');
  const discount = posInt(p.discountMillimes ?? 0, 'discountMillimes', true), transport = posInt(p.transportMillimes ?? 0, 'transportMillimes', true), other = posInt(p.otherMillimes ?? 0, 'otherMillimes', true);
  const lines: any[] = []; let goods = 0;
  for (const l of p.lines) {
    if (!(await tx.query('SELECT 1 FROM products WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, l.productId])).length) throw new BusinessError('invalid_reference', 'product not found in this business');
    const qty = posInt(l.qtyG, 'qtyG'), price = posInt(l.unitPriceMillimes, 'unitPriceMillimes', true), pf = l.packFormat ?? 'bulk';
    if (!PACK_RE.test(pf)) throw new BusinessError('invalid_value', 'packFormat must be "bulk" or like "5000g"');
    const base = Math.round(price * fx); goods += Math.round((qty * base) / 1000);
    lines.push({ id: l.id ?? crypto.randomUUID(), productId: l.productId, grade: l.grade ?? 'A', pf, qty, base, price });
  }
  if (discount > goods) throw new BusinessError('invalid_value', 'discount exceeds the order value');
  return { currency, fx, kind, scope, discount, transport, other, lines, goods };
}
export async function insertLines(tx: Tx, a: Actor, orderId: string, lines: any[]) {
  for (const l of lines) await tx.query(`INSERT INTO sales_lines (id,business_id,order_id,product_id,grade,pack_format,qty_g,unit_price_millimes,orig_unit_price_millimes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [l.id, a.businessId, orderId, l.productId, l.grade, l.pf, l.qty, l.base, l.price]);
}

export const SALES_OPS: Record<string, Op> = {
  /** Quotation or confirmed order. Stock is NOT reduced here — only on confirmed dispatch. */
  'sales.order': { perm: 'sales.write', run: async (tx, a, p, opId, c) => {
    const o = await prepareOrder(tx, a, p); const status = p.status ?? 'quote';
    if (!['quote', 'confirmed'].includes(status)) throw new BusinessError('invalid_value', 'invalid status');
    const at = n(p.createdAt ?? c.now()); const id = p.id ?? opId; const seq = await nextSeq(tx, a.businessId, 'order', yearOf(at)); const orderNo = docNo('SO', yearOf(at), seq);
    await tx.query(`INSERT INTO sales_orders (id,business_id,order_no,customer_id,kind,scope,status,currency,fx_rate,discount_millimes,transport_millimes,other_millimes,notes,created_at,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [id, a.businessId, orderNo, p.customerId, o.kind, o.scope, status, o.currency, o.fx, o.discount, o.transport, o.other, p.notes ?? null, at, a.userId]);
    await insertLines(tx, a, id, o.lines);
    return { orderId: id, orderNo, orderStatus: status, totalMillimes: o.goods - o.discount + o.transport + o.other };
  } },
  'sales.confirm': { perm: 'sales.write', run: async (tx, a, p) => {
    const o = await lockOrder(tx, a, p.orderId); if (o.status !== 'quote') throw new BusinessError('invalid_state', `order is ${o.status}`);
    await tx.query(`UPDATE sales_orders SET status='confirmed' WHERE business_id=$1 AND id=$2`, [a.businessId, o.id]); return { orderId: o.id, orderStatus: 'confirmed' };
  } },
  'sales.cancel': { perm: 'sales.write', run: async (tx, a, p) => {
    const o = await lockOrder(tx, a, p.orderId); if (!['quote', 'confirmed'].includes(o.status)) throw new BusinessError('invalid_state', `order is ${o.status}`);
    if ((await tx.query('SELECT 1 FROM deliveries WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id])).length) throw new BusinessError('has_deliveries', 'an order with deliveries cannot be cancelled');
    if ((await tx.query(`SELECT 1 FROM payments WHERE business_id=$1 AND ref_type='order' AND ref_id=$2`, [a.businessId, o.id])).length) throw new BusinessError('has_payments', 'refund or reassign the payments first');
    await tx.query(`UPDATE sales_orders SET status='cancelled' WHERE business_id=$1 AND id=$2`, [a.businessId, o.id]); return { orderId: o.id, orderStatus: 'cancelled' };
  } },

  /** Confirmed (possibly partial) dispatch: the ONLY place sales reduce inventory. Every leg records its source lot and cost. */
  'sales.dispatch': { perm: 'stock.dispatch', run: async (tx, a, p, opId, c) => {
    const o = await lockOrder(tx, a, p.orderId);
    if (o.status !== 'confirmed') throw new BusinessError('invalid_state', `only confirmed orders can be dispatched (order is ${o.status})`);
    const at = n(p.deliveredAt ?? c.now());
    const open = await tx.query('SELECT id, product_id, grade, pack_format, qty_g::float8 qty, delivered_g::float8 delivered FROM sales_lines WHERE business_id=$1 AND order_id=$2 ORDER BY id FOR UPDATE', [a.businessId, o.id]);
    const todo: { line: any; qty: number }[] = [];
    if (p.all === true) for (const l of open) { if (l.qty - l.delivered > 0) todo.push({ line: l, qty: l.qty - l.delivered }); }
    else for (const d of p.lines ?? []) {
      const line = open.find((l: any) => l.id === d.lineId); if (!line) throw new BusinessError('invalid_reference', 'line does not belong to this order');
      const qty = posInt(d.qtyG, 'qtyG'); if (qty > line.qty - line.delivered) throw new BusinessError('over_delivery', `line ${line.id}: ${qty} g exceeds the remaining ${line.qty - line.delivered} g`);
      todo.push({ line, qty });
    }
    if (!todo.length) throw new BusinessError('missing_field', 'nothing to dispatch');
    const seq = await nextSeq(tx, a.businessId, 'delivery', yearOf(at)); const dn = docNo('DN', yearOf(at), seq); const did = p.id ?? opId;
    await tx.query('INSERT INTO deliveries (id,business_id,order_id,delivery_no,delivered_at,user_id) VALUES ($1,$2,$3,$4,$5,$6)', [did, a.businessId, o.id, dn, at, a.userId]);
    const out: { lineId: string; deliveredG: number; costMillimes: number }[] = [];
    for (const { line, qty } of todo) {
      const legs = await allocateStock(tx, a, `${opId}:${line.id}`, 'DISPATCH', { productId: line.product_id, grade: line.grade, packFormat: line.pack_format }, qty, at, p.strategy);
      for (const g of legs) await tx.query('INSERT INTO delivery_legs (business_id,delivery_id,line_id,lot_id,bucket_key,qty_g,cost_millimes) VALUES ($1,$2,$3,$4,$5,$6,$7)', [a.businessId, did, line.id, g.lotId, g.bucketKey, g.qty, g.cost]);
      await tx.query('UPDATE sales_lines SET delivered_g=delivered_g+$3 WHERE business_id=$1 AND id=$2', [a.businessId, line.id, qty]);
      out.push({ lineId: line.id, deliveredG: qty, costMillimes: legs.reduce((s, g) => s + g.cost, 0) });
    }
    const left = (await tx.query('SELECT 1 FROM sales_lines WHERE business_id=$1 AND order_id=$2 AND delivered_g<qty_g LIMIT 1', [a.businessId, o.id])).length;
    const status = left ? 'confirmed' : 'closed';
    if (!left) await tx.query(`UPDATE sales_orders SET status='closed' WHERE business_id=$1 AND id=$2`, [a.businessId, o.id]);
    return { deliveryId: did, deliveryNo: dn, orderStatus: status, lines: out };
  } },

  'sales.invoice': { perm: 'sales.write', run: async (tx, a, p, opId, c) => {
    const o = await lockOrder(tx, a, p.orderId); if (!['confirmed', 'closed'].includes(o.status)) throw new BusinessError('invalid_state', `cannot invoice an order that is ${o.status}`);
    if ((await tx.query('SELECT 1 FROM invoices WHERE business_id=$1 AND order_id=$2', [a.businessId, o.id])).length) throw new BusinessError('already_exists', 'this order already has an invoice');
    const at = n(p.issuedAt ?? c.now()); const seq = await nextSeq(tx, a.businessId, 'invoice', yearOf(at)); const no = docNo('INV', yearOf(at), seq);
    await tx.query('INSERT INTO invoices (id,business_id,order_id,invoice_no,issued_at,user_id) VALUES ($1,$2,$3,$4,$5,$6)', [p.id ?? opId, a.businessId, o.id, no, at, a.userId]);
    return { invoiceNo: no };
  } },

  /** Customer payment (partial payments allowed; cannot exceed the order total). */
  'sales.pay': { perm: 'sales.write', run: async (tx, a, p, opId, c) => {
    const o = await lockOrder(tx, a, p.orderId); if (!['confirmed', 'closed'].includes(o.status)) throw new BusinessError('invalid_state', `cannot take payment for an order that is ${o.status}`);
    const { currency, fx } = currencyOf(p); const orig = posInt(p.amountMillimes, 'amountMillimes'); const base = Math.round(orig * fx);
    const m = (await orderMoney(tx, a, o.id))!; const paid = n((await tx.query(`SELECT COALESCE(SUM(amount_millimes),0)::float8 s FROM payments WHERE business_id=$1 AND ref_type='order' AND ref_id=$2`, [a.businessId, o.id]))[0].s);
    if (paid + base > orderTotal(m)) throw new BusinessError('overpayment', `payment exceeds the outstanding ${orderTotal(m) - paid}`);
    await tx.query(`INSERT INTO payments (id,business_id,direction,party_type,party_id,ref_type,ref_id,amount_millimes,currency,orig_amount_millimes,fx_rate,method,paid_at,note,user_id) VALUES ($1,$2,'in','customer',$3,'order',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [p.id ?? opId, a.businessId, m.customerId, o.id, base, currency, orig, fx, p.method ?? 'cash', n(p.paidAt ?? c.now()), p.note ?? null, a.userId]);
    return { paidMillimes: paid + base, outstandingMillimes: orderTotal(m) - paid - base };
  } },

  /** Supplier payment for a purchase lot (partial payments allowed; cannot exceed the goods amount). */
  'purchase.pay': { perm: 'purchase.write', run: async (tx, a, p, opId, c) => {
    const lot = (await tx.query('SELECT id, supplier_id, ROUND(gross_qty_g::numeric*unit_price_millimes/1000)::float8 goods FROM purchase_lots WHERE business_id=$1 AND id=$2 FOR UPDATE', [a.businessId, p.lotId]))[0];
    if (!lot) throw new BusinessError('unknown_lot', 'purchase lot not found', 'conflict');
    const { currency, fx } = currencyOf(p); const orig = posInt(p.amountMillimes, 'amountMillimes'); const base = Math.round(orig * fx);
    const paid = n((await tx.query(`SELECT COALESCE(SUM(amount_millimes),0)::float8 s FROM payments WHERE business_id=$1 AND ref_type='lot' AND ref_id=$2`, [a.businessId, lot.id]))[0].s);
    if (paid + base > lot.goods) throw new BusinessError('overpayment', `payment exceeds the outstanding ${lot.goods - paid}`);
    await tx.query(`INSERT INTO payments (id,business_id,direction,party_type,party_id,ref_type,ref_id,amount_millimes,currency,orig_amount_millimes,fx_rate,method,paid_at,note,user_id) VALUES ($1,$2,'out','supplier',$3,'lot',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [p.id ?? opId, a.businessId, lot.supplier_id, lot.id, base, currency, orig, fx, p.method ?? 'cash', n(p.paidAt ?? c.now()), p.note ?? null, a.userId]);
    return { paidMillimes: paid + base, outstandingMillimes: lot.goods - paid - base };
  } },
};
