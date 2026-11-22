import type { Tx } from './db.js';
import { payables, profitability, receivables } from './finance.js';
import { priceBook } from './insights.js';

export interface Report { name: string; columns: string[]; rows: (string | number | null)[][] }
const kg = (g: number | null) => (g === null || g === undefined ? null : Math.round(g) / 1000);
const money = (m: number | null) => (m === null || m === undefined ? null : Math.round(m) / 1000);
const date = (ms: number | null) => (ms === null || ms === undefined ? null : new Date(ms).toISOString().slice(0, 10));

export const REPORT_NAMES = ['stock', 'purchases', 'sales', 'expenses', 'ledger', 'payments', 'payables', 'receivables', 'lot-profit', 'crates', 'losses'] as const;

/** Business reports as plain tables (amounts in base currency units, quantities in kg) so they open correctly in Excel. */
export async function buildReport(db: Tx, bid: string, name: string, from: number, to: number): Promise<Report | null> {
  switch (name) {
    case 'stock': {
      const r = await db.query(`SELECT p.name product, l.lot_number, b.grade, b.pack_format, loc.label location, cr.code crate, b.received_at::float8 received_at, b.deadline::float8 deadline, b.qty_g::float8 qty, b.cost_millimes::float8 cost
        FROM inventory_balances b JOIN products p ON p.business_id=b.business_id AND p.id=b.product_id JOIN purchase_lots l ON l.business_id=b.business_id AND l.id=b.lot_id
        LEFT JOIN locations loc ON loc.business_id=b.business_id AND loc.id=b.location_id LEFT JOIN crates cr ON cr.business_id=b.business_id AND cr.id=b.crate_id WHERE b.business_id=$1 AND b.qty_g>0 ORDER BY p.name, l.lot_number`, [bid]);
      return { name, columns: ['Product', 'Lot', 'Grade', 'Format', 'Location', 'Crate', 'Received', 'Deadline', 'Quantity (kg)', 'Cost', 'Cost per kg'], rows: r.map((x: any) => [x.product, x.lot_number, x.grade, x.pack_format, x.location, x.crate, date(x.received_at), date(x.deadline), kg(x.qty), money(x.cost), money(Math.round((x.cost * 1000) / x.qty))]) };
    }
    case 'purchases': {
      const r = await db.query(`SELECT l.lot_number, p.name product, COALESCE(s.name,l.supplier_name) supplier, l.purchased_at::float8 at, l.gross_qty_g::float8 gross, COALESCE(l.accepted_qty_g,0)::float8 acc, COALESCE(l.rejected_qty_g,0)::float8 rej, l.currency, l.fx_rate::float8 fx,
          l.unit_price_millimes::float8 price, l.expenses_millimes::float8 exp, (ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)+l.expenses_millimes)::float8 total,
          COALESCE((SELECT SUM(amount_millimes) FROM payments x WHERE x.business_id=l.business_id AND x.ref_type='lot' AND x.ref_id=l.id),0)::float8 paid
        FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id LEFT JOIN suppliers s ON s.business_id=l.business_id AND s.id=l.supplier_id WHERE l.business_id=$1 AND l.purchased_at BETWEEN $2 AND $3 ORDER BY l.purchased_at`, [bid, from, to]);
      return { name, columns: ['Lot', 'Product', 'Supplier', 'Date', 'Gross (kg)', 'Accepted (kg)', 'Rejected (kg)', 'Currency', 'Rate', 'Price per kg', 'Expenses', 'Total cost', 'Paid to supplier'], rows: r.map((x: any) => [x.lot_number, x.product, x.supplier, date(x.at), kg(x.gross), kg(x.acc), kg(x.rej), x.currency, x.fx, money(x.price), money(x.exp), money(x.total), money(x.paid)]) };
    }
    case 'sales': {
      const r = await db.query(`SELECT o.order_no, cu.name customer, o.kind, o.scope, o.status, o.created_at::float8 at, p.name product, l.grade, l.pack_format, l.qty_g::float8 qty, l.delivered_g::float8 del, l.unit_price_millimes::float8 price, o.currency
        FROM sales_orders o JOIN customers cu ON cu.business_id=o.business_id AND cu.id=o.customer_id JOIN sales_lines l ON l.business_id=o.business_id AND l.order_id=o.id JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id
        WHERE o.business_id=$1 AND o.created_at BETWEEN $2 AND $3 ORDER BY o.created_at, o.order_no`, [bid, from, to]);
      return { name, columns: ['Order', 'Customer', 'Type', 'Scope', 'Status', 'Date', 'Product', 'Grade', 'Format', 'Ordered (kg)', 'Delivered (kg)', 'Price per kg', 'Line total', 'Order currency'], rows: r.map((x: any) => [x.order_no, x.customer, x.kind, x.scope, x.status, date(x.at), x.product, x.grade, x.pack_format, kg(x.qty), kg(x.del), money(x.price), money(Math.round((x.qty * x.price) / 1000)), x.currency]) };
    }
    case 'expenses': {
      const r = await db.query(`SELECT incurred_at::float8 at, category, description, currency, orig_amount_millimes::float8 orig, fx_rate::float8 fx, amount_millimes::float8 amt FROM expenses WHERE business_id=$1 AND NOT deleted AND incurred_at BETWEEN $2 AND $3 ORDER BY incurred_at`, [bid, from, to]);
      return { name, columns: ['Date', 'Category', 'Description', 'Currency', 'Original amount', 'Rate', 'Amount (base)'], rows: r.map((x: any) => [date(x.at), x.category, x.description, x.currency, money(x.orig), x.fx, money(x.amt)]) };
    }
    case 'ledger': {
      const r = await db.query(`SELECT t.at::float8 at, t.type, l.lot_number, t.bucket_key, t.delta_qty_g::float8 dq, t.delta_cost_millimes::float8 dc, t.tx_id FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id WHERE t.business_id=$1 AND t.at BETWEEN $2 AND $3 ORDER BY t.id`, [bid, from, to]);
      return { name, columns: ['Date', 'Type', 'Lot', 'Position', 'Change (kg)', 'Cost change', 'Transaction'], rows: r.map((x: any) => [date(x.at), x.type, x.lot_number, x.bucket_key, kg(x.dq), money(x.dc), x.tx_id]) };
    }
    case 'payments': {
      const r = await db.query(`SELECT paid_at::float8 at, direction, party_type, ref_type, currency, orig_amount_millimes::float8 orig, fx_rate::float8 fx, amount_millimes::float8 amt, method FROM payments WHERE business_id=$1 AND paid_at BETWEEN $2 AND $3 ORDER BY paid_at`, [bid, from, to]);
      return { name, columns: ['Date', 'Direction', 'Party', 'For', 'Currency', 'Original amount', 'Rate', 'Amount (base)', 'Method'], rows: r.map((x: any) => [date(x.at), x.direction === 'in' ? 'Received' : 'Paid', x.party_type, x.ref_type, x.currency, money(x.orig), x.fx, money(x.amt), x.method]) };
    }
    case 'payables': { const p = await payables(db, bid); return { name, columns: ['Lot', 'Supplier', 'Purchased', 'Due', 'Goods', 'Paid', 'Outstanding'], rows: p.items.map((i: any) => [i.lot_number, i.supplier_name, date(i.purchased_at), date(i.due_at), money(i.goods), money(i.paid), money(i.outstanding)]) }; }
    case 'receivables': { const p = await receivables(db, bid); return { name, columns: ['Order', 'Customer', 'Due', 'Delivered value', 'Paid', 'Outstanding'], rows: p.items.map((i: any) => [i.order_no, i.customer_name, date(i.due_at), money(i.revenue), money(i.paid), money(i.outstanding)]) }; }
    case 'lot-profit': {
      const { priceFor } = await priceBook(db, bid); const r = (await profitability(db, bid, 'lot', from, to, (pid) => priceFor(pid)?.perKg ?? null)) as any[];
      return { name, columns: ['Lot', 'Product', 'Total cost', 'Sold (kg)', 'Sales value', 'Cost of goods sold', 'Realised gross profit', 'Remaining (kg)', 'Remaining cost', 'ESTIMATED potential profit'], rows: r.map((x) => [x.lot_number, x.product_name, money(x.total_cost), kg(x.sold_g), money(x.sales_value), money(x.cost_of_goods_sold), money(x.realized_gross_profit), kg(x.remaining_g), money(x.remaining_cost), money(x.estimate.potential_profit)]) };
    }
    case 'crates': {
      const r = await db.query(`SELECT c.code, ct.name type, c.status, c.max_g::float8 max, c.net_g::float8 net, p.name product, l.lot_number, loc.label FROM crates c JOIN crate_types ct ON ct.business_id=c.business_id AND ct.id=c.type_id LEFT JOIN products p ON p.business_id=c.business_id AND p.id=c.product_id
        LEFT JOIN purchase_lots l ON l.business_id=c.business_id AND l.id=c.lot_id LEFT JOIN locations loc ON loc.business_id=c.business_id AND loc.id=c.location_id WHERE c.business_id=$1 AND NOT c.deleted ORDER BY c.code`, [bid]);
      return { name, columns: ['Crate', 'Type', 'Status', 'Capacity (kg)', 'Net (kg)', 'Product', 'Lot', 'Location'], rows: r.map((x: any) => [x.code, x.type, x.status, kg(x.max), kg(x.net), x.product, x.lot_number, x.label]) };
    }
    case 'losses': {
      const r = await db.query(`SELECT t.at::float8 at, t.type, l.lot_number, p.name product, (-t.delta_qty_g)::float8 q, (-t.delta_cost_millimes)::float8 c FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE t.business_id=$1 AND t.type IN ('LOSS','DAMAGE') AND t.at BETWEEN $2 AND $3 ORDER BY t.at`, [bid, from, to]);
      return { name, columns: ['Date', 'Type', 'Lot', 'Product', 'Quantity (kg)', 'Cost lost'], rows: r.map((x: any) => [date(x.at), x.type, x.lot_number, x.product, kg(x.q), money(x.c)]) };
    }
  }
  return null;
}

/** RFC 4180 CSV with a UTF-8 BOM so Excel shows Arabic and French correctly. Cells starting with = + - @ are neutralised against formula injection. */
export function toCsv(r: Report): string {
  const cell = (v: string | number | null) => { if (v === null || v === undefined) return ''; let s = String(v); if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return '﻿' + [r.columns, ...r.rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
