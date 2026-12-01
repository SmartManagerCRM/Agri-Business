import type { Tx } from './db.js';
import { financeSummary, payables, receivables } from './finance.js';
import { coldRoomUsage, priceBook, stockRows } from './insights.js';

const DAY = 86_400_000;
export type Lang = 'en' | 'fr' | 'ar';
export interface Ctx { productId?: string; price?: number }
export interface Table { cols: string[]; rows: string[][] }
/** Intents whose answers expose money/cost figures: they need finance.read. */
export const FINANCE_INTENTS = new Set(['acquisition_cost', 'margins', 'profit_at_price', 'avg_price', 'avg_purchase_price', 'avg_sale_price', 'margin_calc', 'target_price', 'stock_value', 'purchases_summary', 'sales_summary', 'profit_summary', 'receivables', 'payables', 'expenses', 'lot_info']);

/** Lowercase, strip accents/diacritics, map Arabic-Indic digits to Latin, comma decimals to dots. */
export const norm = (s: string) => s.normalize('NFD').replace(/[̀-ًͯ-ٟ]/g, '').toLowerCase().replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6f0)).replace(/(\d)[,٫](\d)/g, '$1.$2');
const has = (q: string, words: string[]) => words.some((w) => { const n = norm(w); return n.length > 0 && q.includes(n); });
const R = Math.round;
const perKg = (cost: number, g: number) => (g > 0 ? R((cost * 1000) / g) : null);

/* ------------------------------------------------ number parsing ------------------------------------------------ */
/** price after "at / à / @ / بسعر / عند / price", otherwise the last number that is not a quantity or a percentage. */
export function parseNumbers(q: string) {
  const qtyRe = /(\d+(?:\.\d+)?)\s*(kg|kgs|kilo|kilos|kilogram|kilograms|كغ|كلغ|كيلو|t|ton|tons|tonne|tonnes|طن)\b/g; let qtyG: number | null = null;
  const stripped = q.replace(qtyRe, (_m, n, u) => { const v = Number(n); qtyG = R(v * (/^(t|ton|tons|tonne|tonnes|طن)$/.test(u) ? 1_000_000 : 1000)); return ' '; });
  const pctM = stripped.match(/(\d+(?:\.\d+)?)\s*(%|percent|pourcent|pour cent|بالمئه|بالمائه|في المئه|٪)/); const pct = pctM ? Number(pctM[1]) : null;
  const noPct = stripped.replace(/(\d+(?:\.\d+)?)\s*(%|percent|pourcent|pour cent|بالمئه|بالمائه|في المئه|٪)/g, ' ');
  const nums = [...noPct.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  const at = noPct.match(/(?:\bat\b|\ba\b|\bà\b|@|بسعر|عند|price of|price|prix de|prix|سعر)\s*(\d+(?:\.\d+)?)/); const price = at ? Number(at[1]) : nums.length ? nums[nums.length - 1] : null;
  return { qtyG, pct, price: price === null ? null : R(price * 1000), nums, explicit: !!at };
}

/* ------------------------------------------------ the extended intents ------------------------------------------------ */
interface Env { db: Tx; bid: string; now: number; q: string; product: { id: string; name: string } | null; stock: any[]; base: string }
const group = (rows: any[]) => { const m = new Map<string, { id: string; name: string; qty: number; cost: number }>(); for (const r of rows) { const c = m.get(r.product_id) ?? { id: r.product_id, name: r.product_name, qty: 0, cost: 0 }; c.qty += r.qty; c.cost += r.cost; m.set(r.product_id, c); } return [...m.values()].sort((a, b) => b.cost - a.cost); };
const period = (q: string, now: number) => {
  const d = new Date(now); const to = now + DAY;
  if (has(q, ['today', "aujourd", 'اليوم'])) return { key: 'today', from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), to };
  if (has(q, ['this month', 'ce mois', 'هذا الشهر', 'month', 'mois', 'الشهر'])) return { key: 'month', from: Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1), to };
  if (has(q, ['this year', 'cette annee', 'هذه السنه', 'هذه السنة', 'year', 'annee', 'السنه', 'السنة'])) return { key: 'year', from: Date.UTC(d.getUTCFullYear(), 0, 1), to };
  return { key: 'all', from: 0, to };
};

export async function askPlus(e: Env, ctx: Ctx | undefined) {
  const { db, bid, now, q } = e; let product = e.product; const { qtyG, pct, price: rawPrice, nums, explicit } = parseNumbers(q);
  const price = explicit || (nums.length === 1 && !has(q, ['total', 'year', 'month', 'last', 'this', 'السنه', 'الشهر', 'annee', 'mois', 'older', 'days', 'jours', 'يوم'])) ? rawPrice : null;
  const word = (w: string[]) => has(q, w);
  const mean = word(['mean', 'average', 'avg', 'moyen', 'moyenne', 'متوسط', 'معدل']);
  const priceW = word(['price', 'prix', 'سعر', 'اسعار', 'أسعار', 'cost', 'cout', 'تكلفه', 'كلفه', 'تكلفة']);
  const purchaseW = word(['bought', 'purchase', 'purchases', 'achat', 'achete', 'achats', 'شراء', 'اشتريت', 'مشتريات', 'buying']);
  const saleW = word(['sold', 'selling', 'sale', 'sales', 'vendu', 'vente', 'ventes', 'بيع', 'مبيعات', 'بعت']);
  const marginW0 = word(['margin', 'marge', 'profit', 'benefice', 'gain', 'هامش', 'ربح', 'أرباح', 'ارباح']);
  const followUp = !product && ctx?.productId && nums.length > 0 && q.split(/\s+/).length <= 6;
  const marginW = marginW0 || (!!followUp && (explicit || nums.length === 1));
  if (followUp) { const row = e.stock.find((r) => r.product_id === ctx!.productId); if (row) product = { id: row.product_id, name: row.product_name }; }
  const sel = product ? e.stock.filter((r) => r.product_id === product!.id) : e.stock; const grp = group(sel);
  const ctxOut = (extra: Partial<Ctx> = {}): Ctx => ({ productId: product?.id ?? ctx?.productId, ...extra });

  // lot detail: "cost of LOT-2026-000003"
  const lotNo = q.match(/lot-\d{4}-\d{6}/)?.[0]?.toUpperCase();
  if (lotNo) {
    const l = (await db.query(`SELECT l.lot_number, p.name product, COALESCE(s.name,l.supplier_name,'') supplier, l.gross_qty_g::float8 gross, COALESCE(l.accepted_qty_g,0)::float8 accepted, l.received_qty_g::float8 received, l.unit_price_millimes::float8 price, l.expenses_millimes::float8 exp, ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)::float8 goods,
      COALESCE((SELECT SUM(amount_millimes) FROM payments pm WHERE pm.business_id=l.business_id AND pm.ref_type='lot' AND pm.ref_id=l.id),0)::float8 paid, COALESCE((SELECT SUM(qty_g) FROM inventory_balances b WHERE b.business_id=l.business_id AND b.lot_id=l.id),0)::float8 in_stock
      FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id LEFT JOIN suppliers s ON s.business_id=l.business_id AND s.id=l.supplier_id WHERE l.business_id=$1 AND upper(l.lot_number)=$2`, [bid, lotNo]))[0];
    return l ? { intent: 'lot_info', kind: 'actual', lot: { ...l, total: l.goods + l.exp, per_kg_net: perKg(l.goods + l.exp, l.accepted) } } : { intent: 'lot_info', lot: null, lot_number: lotNo };
  }
  // target price for a wanted margin, or break-even
  if (word(['break even', 'breakeven', 'break-even', 'seuil de rentabilite', 'minimum price', 'prix minimum', 'minimum selling', 'الحد الادنى', 'نقطه التعادل', 'التعادل']) || (pct !== null && priceW && word(['sell', 'vendre', 'charge', 'بيع', 'ابيع', 'need', 'faut', 'vente', 'selling', 'target', 'objectif', 'obtain', 'earn', 'get', 'achieve', 'atteindre', 'احقق', 'لتحقيق', 'اريد']))) {
    const rows = grp.filter((g) => g.qty > 0).map((g) => { const c = perKg(g.cost, g.qty)!; const m = pct === null ? 0 : pct / 100; return { name: g.name, qty_g: g.qty, cost_per_kg: c, price_per_kg: m < 1 ? R(c / (1 - m)) : null, markup_price_per_kg: R(c * (1 + m)) }; });
    return { intent: 'target_price', kind: 'forecast', margin_pct: pct ?? 0, rows, ctx: ctxOut() };
  }
  // gross margin at a selling price (one product or all products in stock)
  if (marginW && price !== null && !word(['most', 'plus rentable', 'highest', 'best', 'meilleur', 'اعلى', 'افضل', 'older', 'days'])) {
    const rows = grp.filter((g) => g.qty > 0).map((g) => { const c = perKg(g.cost, g.qty)!; const qg = qtyG !== null ? Math.min(qtyG, g.qty) : g.qty; const m = price - c; return { name: g.name, qty_g: qg, cost_per_kg: c, price_per_kg: price, margin_per_kg: m, margin_pct: price > 0 ? Math.round((m / price) * 1000) / 10 : null, markup_pct: c > 0 ? Math.round((m / c) * 1000) / 10 : null, profit: R((qg * m) / 1000), revenue: R((qg * price) / 1000) }; });
    if (product && rows.length === 1) { const r = rows[0]; return { intent: 'profit_at_price', kind: 'forecast', product: { id: product.id, name: product.name }, price_per_kg: price, qty_g: qtyG, stock_g: r.qty_g, cost_per_kg: r.cost_per_kg, profit: r.profit, revenue: r.revenue, margin_per_kg: r.margin_per_kg, margin_pct: r.margin_pct, markup_pct: r.markup_pct, rows, ctx: ctxOut({ price }) }; }
    return { intent: 'margin_calc', kind: 'forecast', price_per_kg: price, qty_g: qtyG, rows, ctx: ctxOut({ price }) };
  }
  // average price of what is in stock (weighted acquisition cost) with market price when entered
  if (mean && priceW && !purchaseW && !saleW) {
    const { priceFor } = await priceBook(db, bid);
    const rows = grp.map((g) => ({ name: g.name, qty_g: g.qty, avg_cost_per_kg: perKg(g.cost, g.qty), market_per_kg: priceFor(g.id)?.perKg ?? null }));
    const tq = grp.reduce((s, g) => s + g.qty, 0), tc = grp.reduce((s, g) => s + g.cost, 0);
    return { intent: 'avg_price', kind: 'actual', total_qty_g: tq, overall_cost_per_kg: perKg(tc, tq), simple_mean_cost_per_kg: rows.length ? R(rows.filter((r) => r.avg_cost_per_kg !== null).reduce((s, r) => s + r.avg_cost_per_kg!, 0) / rows.filter((r) => r.avg_cost_per_kg !== null).length) : null, rows, ctx: ctxOut() };
  }
  if (mean && priceW && purchaseW) {
    const rows = await db.query(`SELECT p.name, SUM(l.gross_qty_g)::float8 qty, SUM(ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000))::float8 goods, COUNT(*)::int lots FROM purchase_lots l JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1 AND ($2::text IS NULL OR l.product_id=$2) GROUP BY p.name ORDER BY goods DESC`, [bid, product?.id ?? null]);
    return { intent: 'avg_purchase_price', kind: 'actual', rows: rows.map((r: any) => ({ name: r.name, qty_g: r.qty, lots: r.lots, avg_per_kg: perKg(r.goods, r.qty) })), ctx: ctxOut() };
  }
  if (mean && priceW && saleW) {
    const rows = await db.query(`SELECT p.name, SUM(l.qty_g)::float8 qty, SUM(ROUND(l.qty_g::numeric*l.unit_price_millimes/1000))::float8 value FROM sales_lines l JOIN sales_orders o ON o.business_id=l.business_id AND o.id=l.order_id JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE l.business_id=$1 AND o.status<>'cancelled' AND ($2::text IS NULL OR l.product_id=$2) GROUP BY p.name ORDER BY value DESC`, [bid, product?.id ?? null]);
    return { intent: 'avg_sale_price', kind: 'actual', rows: rows.map((r: any) => ({ name: r.name, qty_g: r.qty, avg_per_kg: perKg(r.value, r.qty) })), ctx: ctxOut() };
  }
  if (word(['value', 'valeur', 'worth', 'قيمه', 'قيمة']) && word(['stock', 'inventory', 'inventaire', 'مخزون', 'warehouse', 'entrepot'])) {
    const { priceFor } = await priceBook(db, bid);
    const rows = grp.map((g) => { const mp = priceFor(g.id)?.perKg ?? null; return { name: g.name, qty_g: g.qty, cost: g.cost, est_value: mp === null ? null : R((g.qty * mp) / 1000) }; });
    return { intent: 'stock_value', kind: 'actual', cost: grp.reduce((s, g) => s + g.cost, 0), qty_g: grp.reduce((s, g) => s + g.qty, 0), est_value: rows.every((r) => r.est_value !== null) ? rows.reduce((s, r) => s + r.est_value!, 0) : null, priced: rows.filter((r) => r.est_value !== null).length, rows, ctx: ctxOut() };
  }
  if (word(['owe me', 'owes me', 'who owes', 'owed to me', 'receivable', 'doivent', 'me doit', 'creances', 'مستحقات لي', 'مديني', 'ديون الزبائن', 'يدين', 'unpaid by customers', 'clients doivent'])) {
    const r = await receivables(db, bid); return { intent: 'receivables', kind: 'actual', total: r.total, items: r.items.slice(0, 8).map((i: any) => ({ who: i.customer_name, ref: i.order_no, outstanding: i.outstanding, overdue: i.due_at < now })) };
  }
  if (word(['i owe', 'payable', 'je dois', 'dettes', 'fournisseurs', 'supplier balance', 'owed to suppliers', 'ديون الموردين', 'علي للموردين', 'مستحقات الموردين', 'what do i owe', 'do i owe'])) {
    const r = await payables(db, bid); return { intent: 'payables', kind: 'actual', total: r.total, items: r.items.slice(0, 8).map((i: any) => ({ who: i.supplier_name || '—', ref: i.lot_number, outstanding: i.outstanding, overdue: i.due_at < now })) };
  }
  if (word(['expense', 'depense', 'مصاريف', 'مصروف', 'نفقات', 'spending', 'frais'])) {
    const p = period(q, now); const s = await financeSummary(db, bid, p.from, p.to);
    return { intent: 'expenses', kind: 'actual', period: p.key, total: s.profit.operatingExpenses, rows: s.profit.expensesByCategory.map((c: any) => ({ category: c.category, amount: c.amount })) };
  }
  if ((word(['purchases', 'purchase', 'achats', 'achat', 'مشتريات', 'شراء', 'bought', 'spent on']) && word(['total', 'how much', 'combien', 'كم', 'sum', 'montant', 'مجموع', 'supplier', 'fournisseur', 'مورد', 'top', 'main'])) ) {
    const p = period(q, now); const rows = await db.query(`SELECT COALESCE(s.name,l.supplier_name,'—') who, SUM(ROUND(l.gross_qty_g::numeric*l.unit_price_millimes/1000)+l.expenses_millimes)::float8 amount, SUM(l.gross_qty_g)::float8 qty, COUNT(*)::int lots FROM purchase_lots l LEFT JOIN suppliers s ON s.business_id=l.business_id AND s.id=l.supplier_id WHERE l.business_id=$1 AND l.purchased_at BETWEEN $2 AND $3 AND ($4::text IS NULL OR l.product_id=$4) GROUP BY 1 ORDER BY amount DESC`, [bid, p.from, p.to, product?.id ?? null]);
    return { intent: 'purchases_summary', kind: 'actual', period: p.key, product: product ? { id: product.id, name: product.name } : null, total: rows.reduce((s: number, r: any) => s + r.amount, 0), qty_g: rows.reduce((s: number, r: any) => s + r.qty, 0), lots: rows.reduce((s: number, r: any) => s + r.lots, 0), rows: rows.slice(0, 6) };
  }
  if (word(['sales', 'ventes', 'مبيعات', 'revenue', 'chiffre d', 'turnover', 'sold', 'مداخيل']) && word(['total', 'how much', 'combien', 'كم', 'customer', 'client', 'زبون', 'top', 'best', 'revenue', 'chiffre', 'turnover', 'مجموع', 'مبيعات'])) {
    const p = period(q, now); const rows = await db.query(`SELECT cu.name who, SUM(ROUND(l.qty_g::numeric*l.unit_price_millimes/1000))::float8 amount, SUM(l.qty_g)::float8 qty, COUNT(DISTINCT o.id)::int orders FROM sales_orders o JOIN sales_lines l ON l.business_id=o.business_id AND l.order_id=o.id JOIN customers cu ON cu.business_id=o.business_id AND cu.id=o.customer_id WHERE o.business_id=$1 AND o.status<>'cancelled' AND o.created_at BETWEEN $2 AND $3 AND ($4::text IS NULL OR l.product_id=$4) GROUP BY cu.name ORDER BY amount DESC`, [bid, p.from, p.to, product?.id ?? null]);
    return { intent: 'sales_summary', kind: 'actual', period: p.key, product: product ? { id: product.id, name: product.name } : null, total: rows.reduce((s: number, r: any) => s + r.amount, 0), qty_g: rows.reduce((s: number, r: any) => s + r.qty, 0), orders: rows.reduce((s: number, r: any) => s + r.orders, 0), rows: rows.slice(0, 6) };
  }
  if (marginW && word(['gross', 'brut', 'net', 'result', 'resultat', 'earned', 'made', 'total', 'how much', 'combien', 'كم', 'إجمالي', 'اجمالي', 'صافي', 'مجمل'])) {
    const p = period(q, now); const s = await financeSummary(db, bid, p.from, p.to);
    return { intent: 'profit_summary', kind: 'actual', period: p.key, revenue: s.profit.revenue, cogs: s.profit.costOfGoodsSold, gross_profit: s.profit.grossProfit, opex: s.profit.operatingExpenses, net: s.profit.netOperatingResult, gross_margin_pct: s.profit.revenue > 0 ? Math.round((s.profit.grossProfit / s.profit.revenue) * 1000) / 10 : null };
  }
  if (word(['loss', 'losses', 'perte', 'pertes', 'waste', 'dechet', 'خسارة', 'خسائر', 'فاقد', 'تالف', 'damaged', 'endommage'])) {
    const r = await db.query(`SELECT t.type, p.name, SUM(-t.delta_qty_g)::float8 qty, SUM(-t.delta_cost_millimes)::float8 cost FROM inventory_transactions t JOIN purchase_lots l ON l.business_id=t.business_id AND l.id=t.lot_id JOIN products p ON p.business_id=l.business_id AND p.id=l.product_id WHERE t.business_id=$1 AND t.type IN ('LOSS','DAMAGE') AND ($2::text IS NULL OR l.product_id=$2) GROUP BY t.type, p.name ORDER BY qty DESC`, [bid, product?.id ?? null]);
    const rej = Number((await db.query(`SELECT COALESCE(SUM(rejected_g+damaged_g),0)::float8 v FROM receptions r JOIN purchase_lots l ON l.business_id=r.business_id AND l.id=r.lot_id WHERE r.business_id=$1 AND ($2::text IS NULL OR l.product_id=$2)`, [bid, product?.id ?? null]))[0].v);
    const proc = Number((await db.query(`SELECT COALESCE(SUM(loss_g+damaged_g),0)::float8 v FROM processing_ops WHERE business_id=$1 AND ($2::text IS NULL OR product_id=$2)`, [bid, product?.id ?? null]))[0].v);
    return { intent: 'losses', kind: 'actual', product: product ? { id: product.id, name: product.name } : null, reception_g: rej, processing_g: proc, ledger: r.map((x: any) => ({ type: x.type, name: x.name, qty_g: x.qty, cost: x.cost })), total_g: rej + proc + r.reduce((s: number, x: any) => s + x.qty, 0) };
  }
  if (word(['crate', 'crates', 'caisse', 'caisses', 'صندوق', 'صناديق'])) {
    const r = await db.query(`SELECT status, COUNT(*)::int n, COALESCE(SUM(net_g),0)::float8 g FROM crates WHERE business_id=$1 AND NOT deleted GROUP BY status ORDER BY n DESC`, [bid]);
    return { intent: 'crates', kind: 'actual', rows: r.map((x: any) => ({ status: x.status, n: x.n, qty_g: x.g })), total: r.reduce((s: number, x: any) => s + x.n, 0) };
  }
  if (word(['cold room', 'cold rooms', 'chambre froide', 'chambres froides', 'غرفه تبريد', 'غرف التبريد', 'temperature', 'température', 'درجه الحراره', 'درجة الحرارة'])) {
    const r = await coldRoomUsage(db, bid); return { intent: 'cold_rooms', kind: 'actual', rows: r.map((c: any) => ({ name: c.name, temp: c.temp, humidity: c.humidity, tmin: c.tmin, tmax: c.tmax, stored_g: c.stored_g, capacity_g: c.capacity_g, alarm: c.temp !== null && ((c.tmin !== null && c.temp < c.tmin) || (c.tmax !== null && c.temp > c.tmax)) })) };
  }
  if (word(['market price', 'prix du marche', 'prix marche', 'سعر السوق', 'اسعار السوق', 'أسعار السوق', 'market']) && priceW) {
    const { infos } = await priceBook(db, bid); const names = new Map((await db.query('SELECT id, name FROM products WHERE business_id=$1', [bid])).map((p: any) => [p.id, p.name]));
    return { intent: 'market_price', kind: 'actual', rows: infos.filter((i) => !product || i.product_id === product.id).map((i) => ({ name: names.get(i.product_id) ?? '?', market: i.market, grade: i.grade, per_kg: i.perKg, date: i.date, trend: i.trendPerDay })) };
  }
  return null;
}
export { group, perKg };
