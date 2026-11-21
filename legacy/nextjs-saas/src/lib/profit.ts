import { r2, r4 } from "./money";

/** Profitability calculator (pure). */
export function profitCalc(i: { purchasePrice: number; acquisitionExpenses: number; storageExpenses: number; processingExpenses?: number; packagingExpenses: number; sellingPrice: number; targetMarginPct?: number; lossPct?: number }) {
  const loss = Math.min(99, Math.max(0, i.lossPct ?? 0)) / 100;
  const base = i.purchasePrice + i.acquisitionExpenses + i.storageExpenses + (i.processingExpenses ?? 0) + i.packagingExpenses;
  const totalCost = loss > 0 ? base / (1 - loss) : base; // cost per kg sold after shrinkage
  return { totalCost: r4(totalCost), margin: r4(i.sellingPrice - totalCost), marginPct: i.sellingPrice > 0 ? r2(((i.sellingPrice - totalCost) / i.sellingPrice) * 100) : 0,
    minProfitablePrice: r4(totalCost), minPriceWithTarget: r4(totalCost * (1 + (i.targetMarginPct ?? 0) / 100)) };
}
