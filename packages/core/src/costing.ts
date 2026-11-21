import { allocate, costPerKg, divRound, type Grams, type Millimes } from './units.js';

export interface PurchaseInput {
  grossQty: Grams;
  unitPricePerKg: Millimes;      // price per kg at the purchase currency (already in base currency)
  transport: Millimes; loading: Millimes; unloading: Millimes; commission: Millimes; other: Millimes;
}
export interface ReceptionInput { received: Grams; accepted: Grams; rejected: Grams; damaged: Grams }

export function goodsAmount(p: Pick<PurchaseInput, 'grossQty' | 'unitPricePerKg'>): Millimes {
  return divRound(p.grossQty * p.unitPricePerKg, 1000);
}
export function acquisitionTotal(p: PurchaseInput): Millimes {
  return goodsAmount(p) + p.transport + p.loading + p.unloading + p.commission + p.other;
}

/** Validates a reception and returns the net acquired quantity (accepted stock). */
export function netAcquired(r: ReceptionInput): Grams {
  if ([r.received, r.accepted, r.rejected, r.damaged].some((n) => !Number.isInteger(n) || n < 0))
    throw new RangeError('quantities must be non-negative integers (grams)');
  if (r.accepted + r.rejected + r.damaged !== r.received)
    throw new RangeError('accepted + rejected + damaged must equal received');
  return r.accepted;
}

/**
 * Acquisition cost per kg is computed on the NET ACCEPTED quantity: the cost of rejected
 * and damaged goods is carried by the goods that survive (true landed cost).
 */
export const lotCostPerKg = (p: PurchaseInput, accepted: Grams): Millimes =>
  costPerKg(acquisitionTotal(p), accepted);

/** Split processing outputs' cost. Losses carry no output, so cost shifts onto sellable outputs. */
export function splitProcessingCost(inputCost: Millimes, extra: Millimes, outputs: Grams[]): Millimes[] {
  return allocate(inputCost + extra, outputs);
}

export interface Simulation {
  purchasePerKg: Millimes; acquisitionPerKg: Millimes; storagePerKg: Millimes;
  processingPerKg: Millimes; packagingPerKg: Millimes;
  marketPricePerKg: Millimes; expectedLossPct?: number; // 0..100 – a USER assumption
}
export interface SimulationResult {
  totalCostPerKg: Millimes; marginPerKg: Millimes; marginPct: number | null;
  minProfitablePrice: Millimes; kind: 'forecast';
}
/** Profitability simulator. Always labelled a forecast; market price is user-entered, never invented. */
export function simulate(s: Simulation): SimulationResult {
  const base = s.purchasePerKg + s.acquisitionPerKg + s.storagePerKg + s.processingPerKg + s.packagingPerKg;
  const loss = s.expectedLossPct ?? 0;
  if (loss < 0 || loss >= 100) throw new RangeError('expectedLossPct must be in [0,100)');
  // Selling (1 - loss) of each kg bought: break-even price per sellable kg.
  const min = loss > 0 ? divRound(base * 100, 100 - loss) : base;
  const margin = s.marketPricePerKg - min;
  return {
    totalCostPerKg: base, minProfitablePrice: min, marginPerKg: margin,
    marginPct: s.marketPricePerKg > 0 ? Math.round((margin / s.marketPricePerKg) * 10000) / 100 : null,
    kind: 'forecast',
  };
}
