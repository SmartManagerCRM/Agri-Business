import type { Tx } from './db.js';
import { BusinessError, translatePgError } from './errors.js';
import type { Actor } from './inventory.js';

export interface Field { n: string; t: 'text' | 'int' | 'num' | 'bool' | 'ts' | 'enum' | 'ref'; req?: boolean; en?: readonly string[]; ref?: string; max?: number }
export interface Entity {
  key: string; table: string; read: string; write: string; fields: Field[]; order: string; created?: boolean;
  /** derive/validate before insert/update (e.g. currency conversion) */
  pre?: (b: Record<string, any>, mode: 'create' | 'update') => void;
  post?: (tx: Tx, a: Actor, row: Record<string, any>) => Promise<void>;
  /** refuse deleting a record that other live data still depends on */
  guard?: (tx: Tx, a: Actor, id: string) => Promise<void>;
}
const CUR = ['TND', 'EUR', 'USD', 'SAR', 'GBP'] as const;
const t = (n: string, req = false, max = 500): Field => ({ n, t: 'text', req, max });
const i = (n: string, req = false): Field => ({ n, t: 'int', req });
const ts = (n: string, req = false): Field => ({ n, t: 'ts', req });
const ref = (n: string, table: string, req = false): Field => ({ n, t: 'ref', ref: table, req });
const en = (n: string, vals: readonly string[], req = false): Field => ({ n, t: 'enum', en: vals, req });
const num = (n: string, req = false): Field => ({ n, t: 'num', req });

/** base = orig × rate, computed on the server so the stored base amount can never disagree with the stored rate. */
const convert = (orig: string, base: string) => (b: Record<string, any>) => {
  if (b[orig] === undefined) return;
  const fx = b.fx_rate === undefined ? 1 : Number(b.fx_rate);
  if (!(fx > 0)) throw new BusinessError('invalid_value', 'fx_rate must be positive');
  b[base] = Math.round(Number(b[orig]) * fx);
};

export const ENTITIES: Entity[] = [
  { key: 'products', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM inventory_balances WHERE business_id=$1 AND product_id=$2 AND qty_g>0 UNION ALL SELECT 1 FROM sales_lines l JOIN sales_orders o ON o.business_id=l.business_id AND o.id=l.order_id WHERE l.business_id=$1 AND l.product_id=$2 AND o.status='confirmed' AND l.delivered_g<l.qty_g LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'this product still has stock or open orders'); }, table: 'products', read: 'products.read', write: 'products.write', order: 'name', fields: [t('name', true), t('sku', true, 60), t('category', false, 80), t('variety', false, 80), t('origin', false, 80), t('unit', false, 20), en('storage_type', ['refrigerated', 'frozen', 'controlled_atmosphere', 'ambient']), num('temp_min_c'), num('temp_max_c'), num('humidity_min'), num('humidity_max'), i('max_storage_days'), t('notes', false, 2000)],
    pre: (b) => { if (b.temp_min_c != null && b.temp_max_c != null && Number(b.temp_min_c) > Number(b.temp_max_c)) throw new BusinessError('invalid_range', 'min temperature is above max'); if (b.humidity_min != null && b.humidity_max != null && Number(b.humidity_min) > Number(b.humidity_max)) throw new BusinessError('invalid_range', 'min humidity is above max'); } },
  { key: 'suppliers', table: 'suppliers', read: 'suppliers.read', write: 'suppliers.write', order: 'name', created: true, fields: [t('name', true), t('company'), t('contact_person'), t('phone', false, 40), t('email', false, 120), t('address'), t('country', false, 60), t('tax_id', false, 60), i('payment_terms_days'), t('products_supplied'), t('notes', false, 2000)] },
  { key: 'customers', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM sales_orders WHERE business_id=$1 AND customer_id=$2 AND status='confirmed' LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'this customer has open orders'); }, table: 'customers', read: 'customers.read', write: 'customers.write', order: 'name', created: true, fields: [t('name', true), t('company'), t('contact_person'), t('phone', false, 40), t('email', false, 120), t('address'), t('country', false, 60), t('tax_id', false, 60), i('payment_terms_days'), t('notes', false, 2000)] },
  { key: 'warehouses', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM cold_rooms WHERE business_id=$1 AND warehouse_id=$2 AND NOT deleted UNION ALL SELECT 1 FROM locations WHERE business_id=$1 AND warehouse_id=$2 AND NOT deleted LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'remove its cold rooms and locations first'); }, table: 'warehouses', read: 'warehouse.read', write: 'warehouse.write', order: 'name', fields: [t('name', true), t('address')] },
  { key: 'cold-rooms', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM locations WHERE business_id=$1 AND cold_room_id=$2 AND NOT deleted LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'remove its storage locations first'); }, table: 'cold_rooms', read: 'warehouse.read', write: 'warehouse.write', order: 'name', fields: [ref('warehouse_id', 'warehouses', true), t('name', true), i('capacity_g'), num('temp_min_c'), num('temp_max_c'), num('humidity_min'), num('humidity_max'), en('status', ['operational', 'maintenance', 'offline'])],
    pre: (b) => { if (b.temp_min_c != null && b.temp_max_c != null && Number(b.temp_min_c) > Number(b.temp_max_c)) throw new BusinessError('invalid_range', 'min temperature is above max'); } },
  { key: 'locations', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM inventory_balances WHERE business_id=$1 AND location_id=$2 AND qty_g>0 UNION ALL SELECT 1 FROM crates WHERE business_id=$1 AND location_id=$2 AND NOT deleted LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'stock or crates are still stored here'); }, table: 'locations', read: 'warehouse.read', write: 'warehouse.write', order: 'label', fields: [ref('warehouse_id', 'warehouses', true), ref('cold_room_id', 'cold_rooms'), t('zone', false, 60), t('rack', false, 60), t('shelf', false, 60), t('label', true, 160), i('capacity_g')] },
  { key: 'temperature-records', table: 'temperature_records', read: 'warehouse.read', write: 'warehouse.write', order: 'recorded_at DESC', fields: [ref('cold_room_id', 'cold_rooms', true), num('temp_c'), num('humidity'), ts('recorded_at', true), en('source', ['manual', 'sensor'])],
    pre: (b, m) => { if (m === 'create' && b.temp_c == null && b.humidity == null) throw new BusinessError('missing_field', 'temp_c or humidity required'); },
    post: async (tx, a, row) => { await tx.query(`UPDATE cold_rooms SET current_temp_c=COALESCE($3,current_temp_c), current_humidity=COALESCE($4,current_humidity), reading_at=$5 WHERE business_id=$1 AND id=$2 AND (reading_at IS NULL OR reading_at<=$5)`, [a.businessId, row.cold_room_id, row.temp_c ?? null, row.humidity ?? null, row.recorded_at]); } },
  { key: 'crate-types', guard: async (tx, a, id) => { if ((await tx.query(`SELECT 1 FROM crates WHERE business_id=$1 AND type_id=$2 AND NOT deleted LIMIT 1`, [a.businessId, id])).length) throw new BusinessError('in_use', 'crates of this type still exist'); }, table: 'crate_types', read: 'crates.read', write: 'crates.write', order: 'name', fields: [t('name', true), i('max_g', true), i('tare_g')] },
  { key: 'grades', table: 'grades', read: 'products.read', write: 'products.write', order: 'rank, name', fields: [t('name', true, 40), i('rank'), { n: 'sellable', t: 'bool' }] },
  { key: 'pack-formats', table: 'pack_formats', read: 'products.read', write: 'products.write', order: 'net_g', fields: [t('name', true, 60), i('net_g', true)] },
  { key: 'packaging-materials', table: 'packaging_materials', read: 'packaging.read', write: 'packaging.write', order: 'name', fields: [t('name', true), i('unit_cost_millimes')] },
  { key: 'expenses', table: 'expenses', read: 'finance.read', write: 'finance.write', order: 'incurred_at DESC', fields: [en('category', ['transport', 'storage', 'electricity', 'labor', 'packaging', 'maintenance', 'other'], true), i('orig_amount_millimes', true), en('currency', CUR), num('fx_rate'), ts('incurred_at', true), t('description'), ref('lot_id', 'purchase_lots'), ref('warehouse_id', 'warehouses')],
    pre: (b) => { convert('orig_amount_millimes', 'amount_millimes')(b); } },
  { key: 'exchange-rates', table: 'exchange_rates', read: 'finance.read', write: 'finance.write', order: 'effective_date DESC', fields: [en('currency', CUR, true), num('rate', true), ts('effective_date', true)] },
  { key: 'market-prices', table: 'market_prices', read: 'market.read', write: 'market.write', order: 'price_date DESC', fields: [ref('product_id', 'products', true), t('variety', false, 80), t('grade', false, 40), t('market', true, 120), t('country', false, 60), i('wholesale_millimes'), i('retail_millimes'), en('currency', CUR), num('fx_rate'), ts('price_date', true), t('source', false, 160), t('notes', false, 1000)] },
  { key: 'price-targets', table: 'price_targets', read: 'market.read', write: 'market.write', order: 'product_id', fields: [ref('product_id', 'products', true), t('grade', false, 40), i('target_millimes', true)] },
];
export const ENTITY_BY_KEY = new Map(ENTITIES.map((e) => [e.key, e]));

function validate(e: Entity, body: Record<string, any>, mode: 'create' | 'update'): Record<string, any> {
  const out: Record<string, any> = {};
  for (const f of e.fields) {
    const v = body[f.n];
    if (v === undefined || v === null || v === '') {
      if (mode === 'create' && f.req) throw new BusinessError('missing_field', `${f.n} is required`);
      if (v === null && mode === 'update' && !f.req) out[f.n] = null;
      continue;
    }
    switch (f.t) {
      case 'text': if (typeof v !== 'string' || v.length > (f.max ?? 500)) throw new BusinessError('invalid_value', `${f.n} must be text up to ${f.max ?? 500} chars`); out[f.n] = v.trim(); if (f.req && !out[f.n]) throw new BusinessError('missing_field', `${f.n} is required`); break;
      case 'int': case 'ts': if (!Number.isInteger(Number(v)) || Number(v) < 0) throw new BusinessError('invalid_value', `${f.n} must be a non-negative integer`); out[f.n] = Number(v); break;
      case 'num': if (!Number.isFinite(Number(v))) throw new BusinessError('invalid_value', `${f.n} must be a number`); out[f.n] = Number(v); break;
      case 'bool': out[f.n] = v === true || v === 'true'; break;
      case 'enum': if (!f.en!.includes(v)) throw new BusinessError('invalid_value', `${f.n} must be one of ${f.en!.join(', ')}`); out[f.n] = v; break;
      case 'ref': if (typeof v !== 'string') throw new BusinessError('invalid_value', `${f.n} must be an id`); out[f.n] = v; break;
    }
  }
  if (e.pre) { const merged = { ...body, ...out }; e.pre(merged, mode); for (const k of Object.keys(merged)) if (!(k in body) || merged[k] !== body[k]) out[k] = merged[k]; }
  return out;
}
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function createEntity(tx: Tx, a: Actor, e: Entity, body: Record<string, any>, now: number) {
  const v = validate(e, body, 'create');
  const id = body.id ?? crypto.randomUUID();
  if (typeof id !== 'string' || !ID_RE.test(id)) throw new BusinessError('invalid_id', 'id must be 8-64 chars [A-Za-z0-9_-]');
  await checkRefs(tx, a, e, v);
  const cols = ['id', 'business_id', ...Object.keys(v), ...(e.created ? ['created_at'] : [])];
  const vals = [id, a.businessId, ...Object.values(v), ...(e.created ? [now] : [])];
  try {
    await tx.query(`INSERT INTO ${e.table} (${cols.join(',')}) VALUES (${cols.map((_, k) => `$${k + 1}`).join(',')})`, vals);
  } catch (err) { translatePgError(err); }
  await e.post?.(tx, a, { id, ...v });
  return { id };
}
export async function updateEntity(tx: Tx, a: Actor, e: Entity, id: string, body: Record<string, any>) {
  const v = validate(e, body, 'update');
  if (!Object.keys(v).length) throw new BusinessError('nothing_to_update', 'no valid fields supplied');
  await checkRefs(tx, a, e, v);
  const keys = Object.keys(v);
  try {
    const r = await tx.query(`UPDATE ${e.table} SET ${keys.map((k, n) => `${k}=$${n + 3}`).join(',')} WHERE business_id=$1 AND id=$2 AND NOT deleted RETURNING id`, [a.businessId, id, ...keys.map((k) => v[k])]);
    if (!r.length) throw new BusinessError('not_found', `${e.key} record not found`);
  } catch (err) { translatePgError(err); }
  return { id };
}
export async function deleteEntity(tx: Tx, a: Actor, e: Entity, id: string) {
  await e.guard?.(tx, a, id);
  const r = await tx.query(`UPDATE ${e.table} SET deleted=true WHERE business_id=$1 AND id=$2 AND NOT deleted RETURNING id`, [a.businessId, id]);
  if (!r.length) throw new BusinessError('not_found', `${e.key} record not found`);
  return { id };
}
/** A reference must point at a live record of the SAME business. */
async function checkRefs(tx: Tx, a: Actor, e: Entity, v: Record<string, any>) {
  for (const f of e.fields) {
    if (f.t !== 'ref' || v[f.n] == null) continue;
    const r = await tx.query(`SELECT 1 FROM ${f.ref} WHERE business_id=$1 AND id=$2`, [a.businessId, v[f.n]]);
    if (!r.length) throw new BusinessError('invalid_reference', `${f.n} does not exist in this business`);
  }
}
export async function listEntity(tx: Tx, a: Actor, e: Entity, q: { limit?: number } = {}) {
  const hasDeleted = true;
  return tx.query(`SELECT * FROM ${e.table} WHERE business_id=$1 ${hasDeleted ? 'AND NOT deleted' : ''} ORDER BY ${e.order} LIMIT ${Math.min(q.limit ?? 1000, 2000)}`, [a.businessId]);
}
