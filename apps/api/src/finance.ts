import type { Tx } from './db.js';
import { recognisedRevenue } from './ops-sales.js';

export interface RevEvent { deliveryId: string; orderId: string; at: number; revenue: number; goods: number; cogs: number }
const R = Math.round;

/**
 * Revenue is recognised when goods are DELIVERED (not when ordered or paid). Order-level discount and charges follow the delivered share.
 * Using cumulative rounding per order guarantees the per-delivery amounts add up exactly to the order's recognised revenue.
 */
export async function revenueEvents(db: Tx, bid: string): Promise<RevEvent[]> {
  const orders = await db.query(`SELECT o.id, o.discount_millimes::float8 d, o.transport_millimes::float8 t, o.other_millimes::float8 x FROM sales_orders o WHERE o.business_id=$1 AND EXISTS (SELECT 1 FROM deliveries d WHERE d.business_id=o.business_id AND d.order_id=o.id)`, [bid]);
  if (!orders.length) return [];
  const lines = await db.query(`SELECT l.id, l.order_id, l.qty_g::float8 qty, l.unit_price_millimes::float8 price FROM sales_lines l WHERE l.business_id=$1 AND l.order_id = ANY($2)`, [bid, orders.map((o: any) => o.id)]);
  const per = await db.query(`SELECT d.id delivery_id, d.order_id, d.delivered_at::float8 at, g.line_id, SUM(g.qty_g)::float8 q, SUM(g.cost_millimes)::float8 c
    FROM deliveries d JOIN delivery_legs g ON g.business_id=d.business_id AND g.delivery_id=d.id WHERE d.business_id=$1 GROUP BY d.id, d.order_id, d.delivered_at, g.line_id ORDER BY d.delivered_at, d.id`, [bid]);
  const out: RevEvent[] = []; const oById = new Map(orders.map((o: any) => [o.id, o]));
  for (const oid of oById.keys()) {
    const o = oById.get(oid) as any; const ls = lines.filter((l: any) => l.order_id === oid);
    const goods = ls.reduce((s: number, l: any) => s + R((l.qty * l.price) / 1000), 0);
    const cum = new Map<string, number>(); let prevRev = 0, prevDelivered = 0;
    const deliveries = [...new Set(per.filter((p: any) => p.order_id === oid).map((p: any) => p.delivery_id))];
    for (const did of deliveries) {
      const rows = per.filter((p: any) => p.delivery_id === did); let cogs = 0;
      for (const r of rows) { cum.set(r.line_id, (cum.get(r.line_id) ?? 0) + r.q); cogs += r.c; }
      const delivered = ls.reduce((s: number, l: any) => s + R(((cum.get(l.id) ?? 0) * l.price) / 1000), 0);
      const rev = recognisedRevenue({ goods, delivered, discount: o.d, transport: o.t, other: o.x });
      out.push({ deliveryId: did as string, orderId: oid as string, at: rows[0].at, revenue: rev - prevRev, goods: delivered - prevDelivered, cogs });
      prevRev = rev; prevDelivered = delivered;
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

const inRange = (t: number, from: number, to: number) => t >= from && t <= to;

export async function financeSummary(db: Tx, bid: string, from: number, to: number) {
  const ev = (await revenueEvents(db, bid)).filter((e) => inRange(e.at, from, to));
  const revenue = ev.reduce((s, e) => s + e.revenue, 0), cogs = ev.reduce((s, e) => s + e.cogs, 0);
  const opex = await db.query(`SELECT category, SUM(amount_millimes)::float8 amount FROM expenses WHERE business_id=$1 AND NOT deleted AND incurred_at BETWEEN $2 AND $3 GROUP BY category ORDER BY category`, [bid, from, to]);
  const opexTotal = opex.reduce((s: number, r: any) => s + r.amount, 0);
  const one = async (sql: string, p: unknown[]) => Number((await db.query(sql, p))[0]?.v ?? 0);
  const cash = {
    customerReceipts: await one(`SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM payments WHERE business_id=$1 AND direction='in' AND paid_at BETWEEN $2 AND $3`, [bid, from, to]),
    supplierPayments: await one(`SELECT COALESCE(SUM(amount_millimes),0)::float8 v FROM payments WHERE business_id=$1 AND direction='out' AND paid_at BETWEEN $2 AND $3`, [bid, from, to]),
    purchaseExpenses: await one(`SELECT COALESCE(SUM(expenses_millimes),0)::float8 v FROM purchase_lots WHERE business_id=$1 AND purchased_at BETWEEN $2 AND $3`, [bid, from, to]),
    processingCosts: await one(`SELECT COALESCE(SUM(expense_millimes),0)::float8 v FROM processing_ops WHERE business_id=$1 AND performed_at BETWEEN $2 AND $3`, [bid, from, to]),
    packagingCosts: await one(`SELECT COALESCE(SUM(material_cost_millimes+labor_cost_millimes+processing_cost_millimes),0)::float8 v FROM packaging_ops WHERE business_id=$1 AND performed_at BETWEEN $2 AND $3`, [bid, from, to]),
    operatingExpenses: opexTotal,
  };
  const cashOut = cash.supplierPayments + cash.purchaseExpenses + cash.processingCosts + cash.packagingCosts + cash.operatingExpenses;
  const ap = await payables(db, bid), ar = await receivables(db, bid);
  return {
    period: { from, to },
    profit: { kind: 'actual', basis: 'accrual: revenue recognised on delivery; cost of goods = landed cost of the lots actually delivered', revenue, costOfGoodsSold: cogs, grossProfit: revenue - cogs, operatingExpenses: opexTotal, expensesByCategory: opex, netOperatingResult: revenue - cogs - opexTotal },
    cash: { kind: 'actual', basis: 'money actually paid and received in the period; purchases count when paid, not when bought', ...cash, totalIn: cash.customerReceipts, totalOut: cashOut, netCashFlow: cash.customerReceipts - cashOut },
    payables: ap.total, receivables: ar.total, customerAdvances: ar.advances,
  };
}

/** Money owed to suppliers: goods amount of each lot minus payments made. */
export async function payables(db: Tx, bid: string) {
  const rows = await db.query(`SELECT l.id lot_id, l.lot_number, l.supplier_id, COALESCE(s.name, l.supplier_name, '') supplier_name, l.purchased_at::float8 purchased_at, COALESCE(s.payment_terms_days,0) terms,
      ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)::float8 goods, COALESCE((SELECT SUM(amount_millimes) FROM payments p WHERE p.business_id=l.business_id AND p.ref_type='lot' AND p.ref_id=l.id),0)::float8 paid
    FROM purchase_lots l LEFT JOIN suppliers s ON s.business_id=l.business_id AND s.id=l.supplier_id WHERE l.business_id=$1`, [bid]);
  const open = rows.filter((r: any) => r.goods - r.paid > 0).map((r: any) => ({ ...r, outstanding: r.goods - r.paid, due_at: r.purchased_at + r.terms * 86_400_000 }));
  return { total: open.reduce((s: number, r: any) => s + r.outstanding, 0), items: open };
}
/** Money owed by customers: revenue recognised on delivery minus payments. Overpayment is shown separately as an advance. */
export async function receivables(db: Tx, bid: string) {
  const ev = await revenueEvents(db, bid); const byOrder = new Map<string, { revenue: number; first: number }>();
  for (const e of ev) { const c = byOrder.get(e.orderId) ?? { revenue: 0, first: e.at }; c.revenue += e.revenue; byOrder.set(e.orderId, c); }
  const orders = await db.query(`SELECT o.id, o.order_no, o.customer_id, cu.name customer_name, COALESCE(cu.payment_terms_days,0) terms,
      COALESCE((SELECT SUM(amount_millimes) FROM payments p WHERE p.business_id=o.business_id AND p.ref_type='order' AND p.ref_id=o.id),0)::float8 paid
    FROM sales_orders o JOIN customers cu ON cu.business_id=o.business_id AND cu.id=o.customer_id WHERE o.business_id=$1 AND o.status IN ('confirmed','closed')`, [bid]);
  let total = 0, advances = 0; const items: any[] = [];
  for (const o of orders) {
    const rec = byOrder.get(o.id); const revenue = rec?.revenue ?? 0; const bal = revenue - o.paid;
    if (bal > 0) { total += bal; items.push({ order_id: o.id, order_no: o.order_no, customer_id: o.customer_id, customer_name: o.customer_name, revenue, paid: o.paid, outstanding: bal, due_at: (rec?.first ?? 0) + o.terms * 86_400_000 }); }
    else if (bal < 0) advances += -bal;
  }
  return { total, advances, items };
}

export async function supplierStatement(db: Tx, bid: string, supplierId: string) {
  const s = (await db.query('SELECT id, name, company, phone, email, address, country, tax_id, payment_terms_days FROM suppliers WHERE business_id=$1 AND id=$2', [bid, supplierId]))[0]; if (!s) return null;
  const lots = await db.query(`SELECT l.id, l.lot_number, p.name product_name, l.purchased_at::float8 purchased_at, l.gross_qty_g::float8 gross_g, ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)::float8 goods,
      COALESCE((SELECT SUM(amount_millimes) FROM payments x WHERE x.business_id=l.business_id AND x.ref_type='lot' AND x.ref_id=l.id),0)::float8 paid
    FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1 AND l.supplier_id=$2 ORDER BY l.purchased_at`, [bid, supplierId]);
  const payments = await db.query(`SELECT p.id, l.lot_number, p.amount_millimes::float8 amount, p.currency, p.method, p.paid_at::float8 paid_at FROM payments p JOIN purchase_lots l ON l.business_id=p.business_id AND l.id=p.ref_id WHERE p.business_id=$1 AND p.ref_type='lot' AND l.supplier_id=$2 ORDER BY p.paid_at`, [bid, supplierId]);
  const purchased = lots.reduce((x: number, l: any) => x + l.goods, 0), paid = lots.reduce((x: number, l: any) => x + l.paid, 0);
  return { supplier: s, lots, payments, totals: { purchased, paid, balance: purchased - paid } };
}
export async function customerStatement(db: Tx, bid: string, customerId: string) {
  const c = (await db.query('SELECT id, name, company, phone, email, address, country, tax_id, payment_terms_days FROM customers WHERE business_id=$1 AND id=$2', [bid, customerId]))[0]; if (!c) return null;
  const ar = await receivables(db, bid); const ev = await revenueEvents(db, bid);
  const orders = await db.query(`SELECT o.id, o.order_no, o.status, o.created_at::float8 created_at, COALESCE((SELECT SUM(amount_millimes) FROM payments p WHERE p.business_id=o.business_id AND p.ref_type='order' AND p.ref_id=o.id),0)::float8 paid FROM sales_orders o WHERE o.business_id=$1 AND o.customer_id=$2 AND o.status IN ('confirmed','closed') ORDER BY o.created_at`, [bid, customerId]);
  const rows = orders.map((o: any) => ({ ...o, revenue: ev.filter((e) => e.orderId === o.id).reduce((s, e) => s + e.revenue, 0) }));
  const payments = await db.query(`SELECT p.id, o.order_no, p.amount_millimes::float8 amount, p.currency, p.method, p.paid_at::float8 paid_at FROM payments p JOIN sales_orders o ON o.business_id=p.business_id AND o.id=p.ref_id WHERE p.business_id=$1 AND p.ref_type='order' AND o.customer_id=$2 ORDER BY p.paid_at`, [bid, customerId]);
  const delivered = rows.reduce((s: number, o: any) => s + o.revenue, 0), paid = rows.reduce((s: number, o: any) => s + o.paid, 0);
  return { customer: c, orders: rows, payments, totals: { delivered, paid, balance: delivered - paid }, openItems: ar.items.filter((i: any) => i.customer_id === customerId) };
}

/** Realised profit by lot / product / company, with a clearly separate ESTIMATE for the stock still held. */
export async function profitability(db: Tx, bid: string, level: 'lot' | 'product' | 'company', from: number, to: number, priceOf: (productId: string) => number | null) {
  const sold = await db.query(`SELECT g.lot_id, l.lot_number, l.product_id, p.name product_name, SUM(g.qty_g)::float8 qty, SUM(ROUND(g.qty_g::numeric*sl.unit_price_millimes/1000))::float8 value, SUM(g.cost_millimes)::float8 cost
    FROM delivery_legs g JOIN deliveries d ON d.business_id=g.business_id AND d.id=g.delivery_id JOIN sales_lines sl ON sl.business_id=g.business_id AND sl.id=g.line_id
      JOIN purchase_lots l ON l.business_id=g.business_id AND l.id=g.lot_id JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id
    WHERE g.business_id=$1 AND d.delivered_at BETWEEN $2 AND $3 GROUP BY g.lot_id, l.lot_number, l.product_id, p.name`, [bid, from, to]);
  const held = await db.query(`SELECT lot_id, product_id, SUM(qty_g)::float8 qty, SUM(cost_millimes)::float8 cost FROM inventory_balances WHERE business_id=$1 AND qty_g>0 GROUP BY lot_id, product_id`, [bid]);
  const lots = await db.query(`SELECT l.id, l.lot_number, l.product_id, p.name product_name, (ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)+l.expenses_millimes)::float8 total_cost, COALESCE(l.accepted_qty_g,0)::float8 accepted FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1`, [bid]);
  const rows: any[] = lots.map((l: any) => {
    const s = sold.find((x: any) => x.lot_id === l.id), h = held.find((x: any) => x.lot_id === l.id); const price = priceOf(l.product_id);
    const value = s?.value ?? 0, cost = s?.cost ?? 0, heldQty = h?.qty ?? 0, heldCost = h?.cost ?? 0;
    return { lot_id: l.id, lot_number: l.lot_number, product_id: l.product_id, product_name: l.product_name, total_cost: l.total_cost, sold_g: s?.qty ?? 0, sales_value: value, cost_of_goods_sold: cost, realized_gross_profit: value - cost,
      realized_margin_per_kg: s?.qty ? R(((value - cost) * 1000) / s.qty) : null, remaining_g: heldQty, remaining_cost: heldCost,
      estimate: { kind: 'estimate', market_price_per_kg: price, potential_profit: price !== null && heldQty > 0 ? R((heldQty * price) / 1000) - heldCost : null } };
  }).filter((r: any) => r.sold_g > 0 || r.remaining_g > 0);
  if (level === 'lot') return rows;
  const group = (keyOf: (r: any) => string, label: (r: any) => any) => {
    const m = new Map<string, any>();
    for (const r of rows) {
      const k = keyOf(r); const c = m.get(k) ?? { ...label(r), total_cost: 0, sold_g: 0, sales_value: 0, cost_of_goods_sold: 0, realized_gross_profit: 0, remaining_g: 0, remaining_cost: 0, estimate: { kind: 'estimate', potential_profit: 0, priced: false } };
      for (const f of ['total_cost', 'sold_g', 'sales_value', 'cost_of_goods_sold', 'realized_gross_profit', 'remaining_g', 'remaining_cost']) c[f] += r[f];
      if (r.estimate.potential_profit !== null) { c.estimate.potential_profit += r.estimate.potential_profit; c.estimate.priced = true; }
      m.set(k, c);
    }
    return [...m.values()].map((c) => ({ ...c, realized_margin_per_kg: c.sold_g ? R(((c.sales_value - c.cost_of_goods_sold) * 1000) / c.sold_g) : null, estimate: { ...c.estimate, potential_profit: c.estimate.priced ? c.estimate.potential_profit : null } }));
  };
  if (level === 'product') return group((r) => r.product_id, (r) => ({ product_id: r.product_id, product_name: r.product_name }));
  return group(() => 'all', () => ({ scope: 'company' }))[0] ?? { scope: 'company', sold_g: 0, sales_value: 0, cost_of_goods_sold: 0, realized_gross_profit: 0, remaining_g: 0, remaining_cost: 0, estimate: { kind: 'estimate', potential_profit: null } };
}
