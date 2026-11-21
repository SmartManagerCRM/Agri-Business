/**
 * Exact arithmetic primitives. No floating point is ever used for stock or money.
 *  - Quantity: integer GRAMS.
 *  - Money:    integer MILLIMES (1/1000 of the currency unit; fine for TND, safe for EUR/USD/SAR/GBP).
 */
export type Grams = number;
export type Millimes = number;

export const kgToGrams = (kg: number | string): Grams => Math.round(Number(kg) * 1000);
export const gramsToKg = (g: Grams): number => g / 1000;
export const toMillimes = (amount: number | string): Millimes => Math.round(Number(amount) * 1000);
export const fromMillimes = (m: Millimes): number => m / 1000;

/** Integer division rounding half away from zero. */
export function divRound(n: number, d: number): number {
  if (d === 0) throw new RangeError('division by zero');
  const q = n / d;
  return q < 0 ? -Math.round(-q) : Math.round(q);
}

/** Cost per kg in millimes for a total cost and quantity in grams. */
export const costPerKg = (total: Millimes, qty: Grams): Millimes =>
  qty <= 0 ? 0 : divRound(total * 1000, qty);

/**
 * Split `total` across weights so the parts always sum EXACTLY to `total`
 * (largest-remainder method). Used to allocate expenses to lots/outputs.
 */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) throw new RangeError('weights must sum to > 0');
  const raw = weights.map((w) => (total * w) / sum);
  const floors = raw.map(Math.floor);
  let rest = total - floors.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - floors[i] })).sort((a, b) => b.frac - a.frac);
  for (const o of order) { if (rest <= 0) break; floors[o.i]++; rest--; }
  return floors;
}

export const SUPPORTED_CURRENCIES = ['TND', 'EUR', 'USD', 'SAR', 'GBP'] as const;
export type Currency = (typeof SUPPORTED_CURRENCIES)[number];

/**
 * Convert to base currency. `rate` = base units per 1 unit of `from`, supplied by the business
 * (never invented). The original amount/currency/rate must be stored alongside the result.
 */
export function convert(amount: Millimes, rate: number): Millimes {
  if (!(rate > 0)) throw new RangeError('exchange rate must be positive');
  return Math.round(amount * rate);
}
