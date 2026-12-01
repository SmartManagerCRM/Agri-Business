import type { Tx } from './db.js';
import { profitability } from './finance.js';
import { priceBook, recommendations, stockRows } from './insights.js';
import { askPlus, norm, type Ctx, type Lang } from './assistant-plus.js';
import { compose } from './assistant-text.js';

const DAY = 86_400_000;
export { norm };
const has = (q: string, words: string[]) => words.some((w) => q.includes(norm(w)));

/**
 * Read-only business assistant. It understands EN/FR/AR questions with keyword rules and answers from the database.
 * It returns structured data (the app words it in the user's language) and can never modify records. No LLM is called.
 */
export async function ask(db: Tx, bid: string, text: string, now: number, opts: { lang?: Lang; ctx?: Ctx } = {}) {
  const res: any = await askCore(db, bid, text, now, opts.ctx);
  return compose(db, bid, res, opts.lang ?? 'en');
}
async function askCore(db: Tx, bid: string, text: string, now: number, ctx?: Ctx) {
  const q = norm(text); const products = await db.query('SELECT id, name, variety FROM products WHERE business_id=$1 AND NOT deleted', [bid]);
  const product = products.map((p: any) => ({ p, hit: [p.name, p.variety].filter(Boolean).map(norm).filter((n: string) => n.length > 1 && q.includes(n)).sort((a: string, b: string) => b.length - a.length)[0] }))
    .filter((x) => x.hit).sort((a, b) => b.hit.length - a.hit.length)[0]?.p ?? null;
  const nums = [...q.matchAll(/(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  const stock = (await stockRows(db, bid)).filter((r: any) => !product || r.product_id === product.id);
  const qty = stock.reduce((s: number, r: any) => s + r.qty, 0), cost = stock.reduce((s: number, r: any) => s + r.cost, 0);
  const prod = product ? { id: product.id, name: product.name } : null;
  const plus = await askPlus({ db, bid, now, q, product: prod, stock: await stockRows(db, bid), base: '' }, ctx); if (plus) return plus;

  if (has(q, ['older than', 'plus de', 'plus vieux', 'plus ancien', 'اقدم', 'اكثر من', 'أكثر من']) && has(q, ['day', 'jour', 'يوم', 'ايام']) && nums.length) {
    const days = nums[nums.length - 1]; const lots = new Map<string, any>();
    for (const r of stock) { const age = Math.floor((now - r.received_at) / DAY); if (age > days) { const c = lots.get(r.lot_id) ?? { lot: r.lot_number, product: r.product_name, qty_g: 0, age_days: age }; c.qty_g += r.qty; c.age_days = Math.max(c.age_days, age); lots.set(r.lot_id, c); } }
    return { intent: 'old_lots', days, product: prod, lots: [...lots.values()].sort((a, b) => b.age_days - a.age_days) };
  }
  if (has(q, ['profit', 'benefice', 'bénéfice', 'ربح', 'هامش']) && has(q, [' at ', 'a ', ' à ', 'عند', 'بسعر', 'price', 'prix', 'سعر']) && nums.length && product) {
    const price = Math.round(nums[nums.length - 1] * 1000); const costPerKg = qty ? Math.round((cost * 1000) / qty) : null;
    return { intent: 'profit_at_price', kind: 'forecast', product: prod, price_per_kg: price, stock_g: qty, cost_per_kg: costPerKg, profit: costPerKg === null ? null : Math.round((qty * (price - costPerKg)) / 1000), margin_per_kg: costPerKg === null ? null : price - costPerKg };
  }
  if (has(q, ['where', 'ou est', 'ou sont', 'ou se trouve', 'stocke', 'اين', 'أين', 'مكان']) && product) {
    const places = new Map<string, any>();
    for (const r of stock) { const k = r.location_label ?? r.location_id; const c = places.get(k) ?? { location: k, qty_g: 0, crates: new Set<string>() }; c.qty_g += r.qty; if (r.crate_id) c.crates.add(r.crate_id); places.set(k, c); }
    return { intent: 'locations', product: prod, total_g: qty, places: [...places.values()].map((p) => ({ location: p.location, qty_g: p.qty_g, crates: p.crates.size })) };
  }
  if (has(q, ['how many', 'combien', 'كم', 'quantity', 'quantite', 'stock', 'tons', 'tonnes', 'طن', 'كيلو', 'kg']) && (product || has(q, ['how many', 'combien', 'كم']))) {
    return { intent: 'stock', product: prod, qty_g: qty, lots: new Set(stock.map((r: any) => r.lot_id)).size };
  }
  if (has(q, ['acquisition', 'cout', 'coût', 'cost', 'تكلفه', 'تكلفة', 'كلفة', 'prix de revient', 'paid', 'paye', 'دفعت'])) {
    return { intent: 'acquisition_cost', product: prod, qty_g: qty, total_cost: cost, cost_per_kg: qty ? Math.round((cost * 1000) / qty) : null };
  }
  if (has(q, ['margin', 'marge', 'هامش', 'most profitable', 'plus rentable', 'ارباح', 'أرباح'])) {
    const { priceFor } = await priceBook(db, bid); const rows = (await profitability(db, bid, 'product', 0, now, (pid) => priceFor(pid)?.perKg ?? null)) as any[];
    const estimated = (await recommendations(db, bid, now)).filter((r) => r.forecast.margin_per_kg_millimes !== null).sort((a, b) => b.forecast.margin_per_kg_millimes - a.forecast.margin_per_kg_millimes).slice(0, 5).map((r) => ({ name: r.product_name, margin_per_kg: r.forecast.margin_per_kg_millimes, kind: 'forecast' }));
    return { intent: 'margins', realised: rows.filter((r) => r.sold_g > 0).sort((a, b) => (b.realized_margin_per_kg ?? 0) - (a.realized_margin_per_kg ?? 0)).slice(0, 5).map((r) => ({ name: r.product_name, margin_per_kg: r.realized_margin_per_kg, kind: 'actual' })), estimated };
  }
  if (has(q, ['attention', 'urgent', 'need', 'nécessitent', 'necessitent', 'انتباه', 'عاجل', 'تحتاج', 'problem', 'probleme'])) {
    const recs = (await recommendations(db, bid, now)).filter((r) => r.action === 'sell_now' || r.action === 'enter_price');
    const alerts = await db.query(`SELECT kind, severity, params FROM notifications WHERE business_id=$1 AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 10`, [bid]);
    return { intent: 'attention', products: recs.map((r) => ({ name: r.product_name, action: r.action, reason: r.reason })), alerts };
  }
  return { intent: 'unknown', suggestions: ['stock', 'locations', 'acquisition_cost', 'margins', 'old_lots', 'profit_at_price', 'attention'] };
}
