import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import en from '../src/i18n/en'; import fr from '../src/i18n/fr'; import ar from '../src/i18n/ar';

const dicts = { en, fr, ar } as Record<string, any>;
const get = (d: any, k: string) => k.split('.').reduce((a, s) => (a == null ? a : a[s]), d);
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? (f === 'i18n' ? [] : files(p)) : /\.tsx?$/.test(f) ? [p] : []; });
const src = files(join(__dirname, '../src')).map((f) => readFileSync(f, 'utf8')).join('\n');
const used = new Set([...src.matchAll(/\bt\(\s*['"]([A-Za-z0-9_.-]+\.[A-Za-z0-9_.-]+)['"]/g)].map((m) => m[1]));
const tagline = ['tagline'];
const family = (prefix: string, names: string[]) => names.map((n) => `${prefix}.${n}`);
/** keys built at runtime (t(`prefix.${x}`)) — every possible value must exist */
const dynamic = [
  ...family('nav', ['dashboard', 'products', 'purchases', 'suppliers', 'reception', 'inventory', 'crates', 'warehouses', 'coldrooms', 'processing', 'packaging', 'market', 'sales', 'customers', 'finance', 'reports', 'notifications', 'assistant', 'employees', 'settings']),
  ...family('role', ['owner', 'general_manager', 'warehouse_manager', 'warehouse_operator', 'procurement_officer', 'sales_manager', 'accountant']),
  ...family('products', ['refrigerated', 'frozen', 'controlled_atmosphere', 'ambient']), ...family('f', ['pay_unpaid', 'pay_partial', 'pay_paid', 'm_cash', 'm_bank', 'm_cheque', 'm_transfer', 'st_purchased', 'st_paid', 'st_balance', 'st_delivered']),
  ...family('crates', ['s_empty', 's_occupied', 's_reserved', 's_cleaning', 's_damaged', 's_maintenance', 's_lost', 'm_created', 'm_load', 'm_unload', 'm_transfer', 'm_dispatch', 'm_loss', 'm_damage', 'm_processing', 'm_packaging', 'm_adjustment', 'm_withdraw', 'm_cleaning', 'm_cleaned', 'm_status']),
  ...family('wh', ['st_operational', 'st_maintenance', 'st_offline']), ...family('ledger', ['RECEPTION', 'TRANSFER_IN', 'TRANSFER_OUT', 'PROCESS_IN', 'PROCESS_OUT', 'PACK_IN', 'PACK_OUT', 'DISPATCH', 'LOSS', 'DAMAGE', 'ADJUSTMENT', 'REVERSAL']),
  ...family('rec', ['sell_now', 'sell_soon', 'hold', 'wait_for_price', 'enter_price', 'why_past_deadline', 'why_deadline_near', 'why_old_stock', 'why_no_market_price', 'why_below_minimum_price', 'why_profitable_no_trend_data', 'why_storage_pays', 'why_storage_does_not_pay']),
  ...family('exp', ['transport', 'storage', 'electricity', 'labor', 'packaging', 'maintenance', 'other']), ...family('dashboard', ['p_month', 'p_quarter', 'p_year', 'p_all', 'loss_ledger', 'loss_processing', 'loss_reception']),
  ...family('sales', ['s_quote', 's_confirmed', 's_closed', 's_cancelled', 'd_none', 'd_partial', 'd_full', 'k_wholesale', 'k_retail', 'sc_local', 'sc_export']), ...family('doc', ['quotation', 'order', 'delivery', 'invoice', 'receipt']),
  ...family('rep', ['stock', 'purchases', 'sales', 'expenses', 'ledger', 'payments', 'payables', 'receivables', 'lot-profit', 'crates', 'losses']),
  ...family('notif', ['temperature_out_of_range', 'capacity_high', 'storage_deadline_passed', 'storage_deadline_near', 'price_target_reached', 'payable_due', 'payable_overdue', 'receivable_overdue', 'sev_critical', 'sev_warning', 'sev_info']),
  ...family('emp', ['mod_products', 'mod_suppliers', 'mod_customers', 'mod_purchase', 'mod_reception', 'mod_stock', 'mod_crates', 'mod_warehouse', 'mod_processing', 'mod_packaging', 'mod_market', 'mod_sales', 'mod_finance', 'mod_reports']),
  ...family('asst', ['q_stock', 'q_locations', 'q_acquisition_cost', 'q_margins', 'q_old_lots', 'q_profit_at_price', 'q_attention', 'm_realised', 'm_estimated', 'c_avg', 'c_value', 'c_purchases', 'c_sales', 'c_profit', 'c_receivables', 'c_payables', 'c_expenses', 'c_losses', 'c_crates', 'c_market', 'f_margin', 'f_target', 'q_stock', 'q_margins', 'q_attention', 'q_old_lots', 'clear']),
  // every error code the server can return to a user
  ...family('errors', ['invalid_credentials', 'locked', 'user_suspended', 'device_limit', 'device_revoked', 'license_expired', 'license_revoked', 'license_unknown', 'license_bad_signature', 'license_malformed', 'license_not_yet_valid', 'license_key_not_configured', 'already_activated', 'weak_password', 'missing_fields', 'missing_field', 'network', 'no_server', 'unauthorized', 'access_revoked', 'forbidden', 'server_error', 'duplicate', 'sku_taken', 'invalid_reference', 'invalid_value', 'invalid_range', 'not_found', 'nothing_to_update', 'unknown_entity', 'invalid_id', 'insufficient_stock', 'unknown_lot', 'mass_balance', 'invalid_qty', 'crate_capacity', 'crate_mixed', 'crate_unavailable', 'crate_not_empty', 'crate_empty', 'same_location', 'reason_required', 'use_crate_ops', 'cost_required', 'overpayment', 'over_delivery', 'invalid_state', 'has_deliveries', 'has_payments', 'already_exists', 'invalid_currency', 'invalid_amounts', 'unknown_kind', 'invalid_version', 'invalid_url', 'no_cost_basis', 'in_use', 'stock_already_used', 'has_receptions', 'has_invoice', 'over_receipt']),
];
const all = [...new Set([...used, ...dynamic, ...tagline])];
const ph = (s: string) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

describe('translations', () => {
  it('scans a realistic number of keys from the source', () => { expect(used.size).toBeGreaterThan(300); });
  for (const [lang, d] of Object.entries(dicts)) it(`${lang}: every key used by the app exists and is non-empty`, () => {
    const missing = all.filter((k) => { const v = get(d, k); return typeof v !== 'string' || !v.trim(); });
    expect(missing).toEqual([]);
  });
  it('fr and ar use exactly the same {{placeholders}} as en for every key', () => {
    const bad: string[] = [];
    for (const k of all) { const e = ph(get(en, k)); for (const l of ['fr', 'ar']) if (ph(get(dicts[l], k)) !== e) bad.push(`${l}:${k}`); }
    expect(bad).toEqual([]);
  });
  it('no dictionary has leftover English-only text where a translation is required', () => {
    // Arabic must actually contain Arabic script for user-facing strings (spot check across all keys)
    const latinOnly = all.filter((k) => { const v = String(get(ar, k)); return !/[؀-ۿ]/.test(v) && !/^(SKU|FIFO|FEFO|kg|%)/.test(v) && v.length > 12; });
    expect(latinOnly).toEqual([]);
  });
});
