import type { Context } from 'hono';
import type { Db } from './db.js';
import { LINE_AMT, DELIV_AMT } from './ops-sales.js';

type H = { db: Db; need: (perm: string) => any; err: (c: Context, s: number, code: string, msg?: string) => Response };
const bid = (c: Context) => (c.get('auth') as any).actor.businessId as string;
const lim = (c: Context, d = 200) => Math.min(Math.max(parseInt(c.req.query('limit') ?? String(d), 10) || d, 1), 1000);

/** Purchase lot rows with computed totals, payments and the true landed cost per kg. */
export const LOT_SQL = `
  SELECT l.id, l.lot_number, l.product_id, p.name product_name, l.supplier_id, COALESCE(s.name, l.supplier_name) supplier_name, l.purchased_at::float8 purchased_at,
    l.gross_qty_g::float8 gross_g, l.received_qty_g::float8 received_g, COALESCE(l.accepted_qty_g,0)::float8 accepted_g, COALESCE(l.rejected_qty_g,0)::float8 rejected_g, COALESCE(l.damaged_qty_g,0)::float8 damaged_g,
    l.unit_price_millimes::float8 unit_price_millimes, l.orig_unit_price_millimes::float8 orig_unit_price_millimes, l.currency, l.fx_rate::float8 fx_rate,
    l.transport_millimes::float8 transport_millimes, l.loading_millimes::float8 loading_millimes, l.unloading_millimes::float8 unloading_millimes, l.commission_millimes::float8 commission_millimes, l.other_millimes::float8 other_millimes,
    l.expenses_millimes::float8 expenses_millimes, ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)::float8 goods_millimes,
    (ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)+l.expenses_millimes)::float8 total_cost_millimes,
    COALESCE((SELECT SUM(amount_millimes) FROM payments pm WHERE pm.business_id=l.business_id AND pm.ref_type='lot' AND pm.ref_id=l.id),0)::float8 paid_millimes,
    l.max_storage_days, l.notes
  FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id LEFT JOIN suppliers s ON s.business_id=l.business_id AND s.id=l.supplier_id`;
const lotOut = (r: any) => ({ ...r, outstanding_millimes: r.goods_millimes - r.paid_millimes, payment_status: r.paid_millimes <= 0 ? (r.goods_millimes > 0 ? 'unpaid' : 'paid') : r.paid_millimes >= r.goods_millimes ? 'paid' : 'partial',
  net_cost_per_kg_millimes: r.accepted_g > 0 ? Math.round((r.total_cost_millimes * 1000) / r.accepted_g) : null });

export function registerReads(app: any, { db, need, err }: H) {
  app.get('/v1/purchases', need('purchase.read'), async (c: Context) => c.json((await db.query(`${LOT_SQL} WHERE l.business_id=$1 ORDER BY l.purchased_at DESC, l.lot_number DESC LIMIT ${lim(c)}`, [bid(c)])).map(lotOut)));
  app.get('/v1/purchases/:id', need('purchase.read'), async (c: Context) => {
    const r = (await db.query(`${LOT_SQL} WHERE l.business_id=$1 AND l.id=$2`, [bid(c), c.req.param('id')]))[0]; if (!r) return err(c, 404, 'not_found');
    const receptions = await db.query(`SELECT id, received_g::float8, measured_g::float8, crates_count, accepted_g::float8, rejected_g::float8, damaged_g::float8, grade, location_id, cost_allocated_millimes::float8, inspected_at::float8, notes FROM receptions WHERE business_id=$1 AND lot_id=$2 ORDER BY inspected_at`, [bid(c), r.id]);
    const payments = await db.query(`SELECT id, amount_millimes::float8, currency, orig_amount_millimes::float8, fx_rate::float8, method, paid_at::float8, note FROM payments WHERE business_id=$1 AND ref_type='lot' AND ref_id=$2 ORDER BY paid_at`, [bid(c), r.id]);
    return c.json({ ...lotOut(r), receptions, payments });
  });

  app.get('/v1/inventory', need('stock.read'), async (c: Context) => c.json(await db.query(`
    SELECT b.bucket_key, b.product_id, p.name product_name, b.lot_id, l.lot_number, b.grade, b.location_id, loc.label location_label, b.crate_id, cr.code crate_code, b.pack_format,
      b.received_at::float8 received_at, b.deadline::float8 deadline, b.qty_g::float8 qty_g, b.cost_millimes::float8 cost_millimes
    FROM inventory_balances b JOIN products p ON p.business_id=b.business_id AND p.id=b.product_id JOIN purchase_lots l ON l.business_id=b.business_id AND l.id=b.lot_id
      LEFT JOIN locations loc ON loc.business_id=b.business_id AND loc.id=b.location_id LEFT JOIN crates cr ON cr.business_id=b.business_id AND cr.id=b.crate_id
    WHERE b.business_id=$1 AND b.qty_g>0 AND ($2::text IS NULL OR b.product_id=$2) ORDER BY b.received_at, b.bucket_key`, [bid(c), c.req.query('productId') ?? null])));
  app.get('/v1/ledger', need('stock.read'), async (c: Context) => c.json(await db.query(`
    SELECT t.id::float8 id, t.tx_id, t.type, t.bucket_key, t.lot_id, l.lot_number, t.delta_qty_g::float8 delta_qty_g, t.delta_cost_millimes::float8 delta_cost_millimes, t.at::float8 at, t.user_id
    FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id WHERE t.business_id=$1 AND ($2::text IS NULL OR t.lot_id=$2) AND ($3::text IS NULL OR t.bucket_key LIKE $3 || '%')
    ORDER BY t.id DESC LIMIT ${lim(c, 200)}`, [bid(c), c.req.query('lotId') ?? null, c.req.query('product') ?? null])));

  const CRATE_SQL = `SELECT c.id, c.code, c.status, c.type_id, ct.name type_name, c.max_g::float8 max_g, c.net_g::float8 net_g, c.product_id, p.name product_name, c.lot_id, l.lot_number, c.grade, c.location_id, loc.label location_label, c.loaded_at::float8 loaded_at, c.notes
    FROM crates c JOIN crate_types ct ON ct.business_id=c.business_id AND ct.id=c.type_id LEFT JOIN products p ON p.business_id=c.business_id AND p.id=c.product_id
    LEFT JOIN purchase_lots l ON l.business_id=c.business_id AND l.id=c.lot_id LEFT JOIN locations loc ON loc.business_id=c.business_id AND loc.id=c.location_id`;
  app.get('/v1/crates', need('crates.read'), async (c: Context) => c.json(await db.query(`${CRATE_SQL} WHERE c.business_id=$1 AND NOT c.deleted AND ($2::text IS NULL OR c.status=$2) ORDER BY c.code LIMIT ${lim(c, 500)}`, [bid(c), c.req.query('status') ?? null])));
  app.get('/v1/crates/by-code/:code', need('crates.read'), async (c: Context) => {
    const r = (await db.query(`${CRATE_SQL} WHERE c.business_id=$1 AND c.code=$2 AND NOT c.deleted`, [bid(c), c.req.param('code')]))[0]; return r ? c.json(r) : err(c, 404, 'not_found');
  });
  app.get('/v1/crates/:id/movements', need('crates.read'), async (c: Context) => c.json(await db.query(`
    SELECT m.kind, m.qty_g::float8 qty_g, m.at::float8 at, m.note, fl.label from_label, tl.label to_label, p.name product_name, l.lot_number
    FROM crate_movements m LEFT JOIN locations fl ON fl.business_id=m.business_id AND fl.id=m.from_location LEFT JOIN locations tl ON tl.business_id=m.business_id AND tl.id=m.to_location
      LEFT JOIN products p ON p.business_id=m.business_id AND p.id=m.product_id LEFT JOIN purchase_lots l ON l.business_id=m.business_id AND l.id=m.lot_id
    WHERE m.business_id=$1 AND m.crate_id=$2 ORDER BY m.id DESC LIMIT 200`, [bid(c), c.req.param('id')])));

  const ORDER_SQL = `SELECT o.id, o.order_no, o.customer_id, cu.name customer_name, o.kind, o.scope, o.status, o.currency, o.fx_rate::float8 fx_rate, o.discount_millimes::float8 discount_millimes, o.transport_millimes::float8 transport_millimes,
      o.other_millimes::float8 other_millimes, o.notes, o.created_at::float8 created_at,
      COALESCE((SELECT SUM(${LINE_AMT}) FROM sales_lines l WHERE l.business_id=o.business_id AND l.order_id=o.id),0)::float8 goods_millimes,
      COALESCE((SELECT SUM(${DELIV_AMT}) FROM sales_lines l WHERE l.business_id=o.business_id AND l.order_id=o.id),0)::float8 delivered_goods_millimes,
      COALESCE((SELECT SUM(qty_g) FROM sales_lines l WHERE l.business_id=o.business_id AND l.order_id=o.id),0)::float8 qty_g,
      COALESCE((SELECT SUM(delivered_g) FROM sales_lines l WHERE l.business_id=o.business_id AND l.order_id=o.id),0)::float8 delivered_g,
      COALESCE((SELECT SUM(amount_millimes) FROM payments pm WHERE pm.business_id=o.business_id AND pm.ref_type='order' AND pm.ref_id=o.id),0)::float8 paid_millimes,
      (SELECT invoice_no FROM invoices i WHERE i.business_id=o.business_id AND i.order_id=o.id) invoice_no
    FROM sales_orders o JOIN customers cu ON cu.business_id=o.business_id AND cu.id=o.customer_id`;
  const orderOut = (r: any) => { const total = r.goods_millimes - r.discount_millimes + r.transport_millimes + r.other_millimes;
    return { ...r, total_millimes: total, outstanding_millimes: total - r.paid_millimes, payment_status: r.paid_millimes <= 0 ? 'unpaid' : r.paid_millimes >= total ? 'paid' : 'partial',
      delivery_status: r.delivered_g <= 0 ? 'none' : r.delivered_g >= r.qty_g ? 'full' : 'partial' }; };
  app.get('/v1/sales/orders', need('sales.read'), async (c: Context) => c.json((await db.query(`${ORDER_SQL} WHERE o.business_id=$1 AND ($2::text IS NULL OR o.customer_id=$2) ORDER BY o.created_at DESC, o.order_no DESC LIMIT ${lim(c)}`, [bid(c), c.req.query('customerId') ?? null])).map(orderOut)));
  app.get('/v1/sales/orders/:id', need('sales.read'), async (c: Context) => {
    const r = (await db.query(`${ORDER_SQL} WHERE o.business_id=$1 AND o.id=$2`, [bid(c), c.req.param('id')]))[0]; if (!r) return err(c, 404, 'not_found');
    const lines = await db.query(`SELECT l.id, l.product_id, p.name product_name, l.grade, l.pack_format, l.qty_g::float8 qty_g, l.delivered_g::float8 delivered_g, l.unit_price_millimes::float8 unit_price_millimes, l.orig_unit_price_millimes::float8 orig_unit_price_millimes
      FROM sales_lines l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1 AND l.order_id=$2 ORDER BY l.id`, [bid(c), r.id]);
    const deliveries = await db.query(`SELECT d.id, d.delivery_no, d.delivered_at::float8 delivered_at, COALESCE(json_agg(json_build_object('line_id', g.line_id, 'lot_number', l.lot_number, 'qty_g', g.qty_g::float8, 'cost_millimes', g.cost_millimes::float8)) FILTER (WHERE g.id IS NOT NULL), '[]') legs
      FROM deliveries d LEFT JOIN delivery_legs g ON g.business_id=d.business_id AND g.delivery_id=d.id LEFT JOIN purchase_lots l ON l.business_id=g.business_id AND l.id=g.lot_id WHERE d.business_id=$1 AND d.order_id=$2 GROUP BY d.id ORDER BY d.delivered_at`, [bid(c), r.id]);
    const payments = await db.query(`SELECT id, amount_millimes::float8, currency, orig_amount_millimes::float8, fx_rate::float8, method, paid_at::float8, note FROM payments WHERE business_id=$1 AND ref_type='order' AND ref_id=$2 ORDER BY paid_at`, [bid(c), r.id]);
    const customer = (await db.query('SELECT name, company, phone, email, address, country, tax_id FROM customers WHERE business_id=$1 AND id=$2', [bid(c), r.customer_id]))[0];
    const business = (await db.query('SELECT name, base_currency FROM businesses WHERE id=$1', [bid(c)]))[0];
    return c.json({ ...orderOut(r), lines, deliveries, payments, customer, business });
  });

  app.get('/v1/processing', need('processing.read'), async (c: Context) => c.json(await db.query(`
    SELECT o.id, o.op_no, o.product_id, p.name product_name, o.input_g::float8 input_g, o.input_cost_millimes::float8 input_cost_millimes, o.loss_g::float8 loss_g, o.damaged_g::float8 damaged_g, o.expense_millimes::float8 expense_millimes, o.employees, o.notes, o.performed_at::float8 performed_at,
      COALESCE((SELECT json_agg(json_build_object('grade', grade, 'qty_g', qty, 'cost_millimes', cost) ORDER BY grade) FROM (SELECT grade, SUM(qty_g)::float8 qty, SUM(cost_millimes)::float8 cost FROM processing_lines x WHERE x.business_id=o.business_id AND x.op_id=o.id AND x.side='out' GROUP BY grade) g),'[]') outputs
    FROM processing_ops o JOIN products p ON p.business_id=o.business_id AND p.id=o.product_id WHERE o.business_id=$1 ORDER BY o.performed_at DESC LIMIT ${lim(c)}`, [bid(c)])));
  app.get('/v1/packaging', need('packaging.read'), async (c: Context) => c.json(await db.query(`
    SELECT o.id, o.op_no, o.product_id, p.name product_name, o.grade, o.format_name, o.pack_g::float8 pack_g, o.packs::float8 packs, o.net_g::float8 net_g, o.material_cost_millimes::float8 material_cost_millimes, o.labor_cost_millimes::float8 labor_cost_millimes,
      o.processing_cost_millimes::float8 processing_cost_millimes, o.input_cost_millimes::float8 input_cost_millimes, o.total_cost_millimes::float8 total_cost_millimes, o.performed_at::float8 performed_at,
      ROUND(o.total_cost_millimes::numeric*1000/o.net_g)::float8 cost_per_kg_millimes, ROUND(o.total_cost_millimes::numeric/o.packs)::float8 cost_per_pack_millimes
    FROM packaging_ops o JOIN products p ON p.business_id=o.business_id AND p.id=o.product_id WHERE o.business_id=$1 ORDER BY o.performed_at DESC LIMIT ${lim(c)}`, [bid(c)])));

  /** Full traceability for one purchase lot: where it came from, what happened to it, who bought it. */
  app.get('/v1/lots/:id/trace', need('stock.read'), async (c: Context) => {
    const id = c.req.param('id'); const b = bid(c);
    const lot = (await db.query(`${LOT_SQL} WHERE l.business_id=$1 AND l.id=$2`, [b, id]))[0]; if (!lot) return err(c, 404, 'not_found');
    return c.json({ lot: lotOut(lot),
      receptions: await db.query('SELECT accepted_g::float8, rejected_g::float8, damaged_g::float8, grade, inspected_at::float8 FROM receptions WHERE business_id=$1 AND lot_id=$2 ORDER BY inspected_at', [b, id]),
      processing: await db.query(`SELECT o.op_no, x.side, x.grade, x.qty_g::float8 qty_g, x.cost_millimes::float8 cost_millimes FROM processing_lines x JOIN processing_ops o ON o.business_id=x.business_id AND o.id=x.op_id WHERE x.business_id=$1 AND x.lot_id=$2 ORDER BY o.performed_at, x.id`, [b, id]),
      packaging: await db.query(`SELECT o.op_no, x.side, o.format_name, x.qty_g::float8 qty_g, x.cost_millimes::float8 cost_millimes FROM packaging_lines x JOIN packaging_ops o ON o.business_id=x.business_id AND o.id=x.op_id WHERE x.business_id=$1 AND x.lot_id=$2 ORDER BY o.performed_at, x.id`, [b, id]),
      sales: await db.query(`SELECT d.delivery_no, so.order_no, cu.name customer_name, g.qty_g::float8 qty_g, g.cost_millimes::float8 cost_millimes, d.delivered_at::float8 delivered_at FROM delivery_legs g JOIN deliveries d ON d.business_id=g.business_id AND d.id=g.delivery_id JOIN sales_orders so ON so.business_id=d.business_id AND so.id=d.order_id JOIN customers cu ON cu.business_id=so.business_id AND cu.id=so.customer_id WHERE g.business_id=$1 AND g.lot_id=$2 ORDER BY d.delivered_at`, [b, id]),
      stock: await db.query(`SELECT grade, pack_format, location_id, qty_g::float8 qty_g, cost_millimes::float8 cost_millimes FROM inventory_balances WHERE business_id=$1 AND lot_id=$2 AND qty_g>0`, [b, id]) });
  });
}
