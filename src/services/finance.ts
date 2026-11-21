import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { exchangeRates, expenses, purchaseLots, warehouses } from "@/db/schema";
import { audit, BizError, getTenant, resolveFx, type Ctx } from "./common";
import { r4 } from "@/lib/money";

export const EXPENSE_CATEGORIES = ["transportation", "storage", "electricity", "labor", "packaging_materials", "maintenance", "rent", "taxes", "other"] as const;

export async function createExpense(tx: Tx, ctx: Ctx, i: { category: string; description: string; amount: number; currency: string; fxRate?: number | null; expenseDate: string; lotId?: string | null; warehouseId?: string | null; paid?: boolean; notes?: string | null }) {
  if (i.amount <= 0) throw new BizError("Amount must be positive");
  if (!EXPENSE_CATEGORIES.includes(i.category as never)) throw new BizError("Unknown expense category");
  const tenant = await getTenant(tx, ctx);
  if (i.lotId) { const [l] = await tx.select({ id: purchaseLots.id }).from(purchaseLots).where(and(eq(purchaseLots.id, i.lotId), eq(purchaseLots.tenantId, ctx.tenantId))); if (!l) throw new BizError("Lot not found"); }
  if (i.warehouseId) { const [w] = await tx.select({ id: warehouses.id }).from(warehouses).where(and(eq(warehouses.id, i.warehouseId), eq(warehouses.tenantId, ctx.tenantId))); if (!w) throw new BizError("Warehouse not found"); }
  const fx = await resolveFx(tx, ctx, i.currency, tenant.baseCurrency, i.fxRate, i.expenseDate);
  const [e] = await tx.insert(expenses).values({ tenantId: ctx.tenantId, category: i.category, description: i.description, amount: i.amount, currency: i.currency, fxRate: fx, amountBase: r4(i.amount * fx), expenseDate: i.expenseDate, lotId: i.lotId ?? null, warehouseId: i.warehouseId ?? null, paid: i.paid ?? true, notes: i.notes ?? null, createdBy: ctx.userId }).returning();
  await audit(tx, ctx, "create", "expense", e.id, null, { amountBase: e.amountBase, category: e.category });
  return e;
}

export async function setExchangeRate(tx: Tx, ctx: Ctx, i: { currency: string; rateToBase: number; effectiveDate: string }) {
  const tenant = await getTenant(tx, ctx);
  if (i.currency === tenant.baseCurrency) throw new BizError("The base currency always has rate 1");
  if (!(i.rateToBase > 0)) throw new BizError("Rate must be positive");
  const [r] = await tx.insert(exchangeRates).values({ tenantId: ctx.tenantId, currency: i.currency, rateToBase: i.rateToBase, effectiveDate: i.effectiveDate }).returning();
  await audit(tx, ctx, "create", "exchange_rate", r.id, null, i);
  return r;
}
