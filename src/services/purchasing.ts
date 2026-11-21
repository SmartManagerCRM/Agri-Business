import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { payments, products, purchaseLots, purchases, qualityInspections, receptions, suppliers, grades } from "@/db/schema";
import { audit, BizError, getTenant, nextSequence, resolveFx, type Ctx } from "./common";
import { post } from "./inventory";
import { r2, r3, r4 } from "@/lib/money";

export interface PurchaseInput {
  supplierId: string; productId: string; varietyName?: string | null; origin?: string | null; purchaseDate: string;
  quantityKg: number; pricePerKg: number; currency: string; fxRate?: number | null;
  transportCost?: number; loadingCost?: number; unloadingCost?: number; commission?: number; otherCosts?: number;
  dueDate?: string | null; notes?: string | null;
  initialPayment?: { amount: number; method: string } | null;
}

export function computePurchaseTotals(i: Pick<PurchaseInput, "quantityKg" | "pricePerKg" | "transportCost" | "loadingCost" | "unloadingCost" | "commission" | "otherCosts">, fx: number) {
  const productAmount = r4(i.quantityKg * i.pricePerKg);
  const expenses = r4((i.transportCost ?? 0) + (i.loadingCost ?? 0) + (i.unloadingCost ?? 0) + (i.commission ?? 0) + (i.otherCosts ?? 0));
  const total = r4(productAmount + expenses);
  return { productAmount, expenses, total, productBase: r4(productAmount * fx), expensesBase: r4(expenses * fx), totalBase: r4(total * fx) };
}

export async function createPurchase(tx: Tx, ctx: Ctx, i: PurchaseInput) {
  if (i.quantityKg <= 0) throw new BizError("Quantity must be greater than zero");
  if (i.pricePerKg < 0) throw new BizError("Price cannot be negative");
  for (const k of ["transportCost", "loadingCost", "unloadingCost", "commission", "otherCosts"] as const) if ((i[k] ?? 0) < 0) throw new BizError("Expenses cannot be negative");
  const tenant = await getTenant(tx, ctx);
  const [sup] = await tx.select().from(suppliers).where(and(eq(suppliers.id, i.supplierId), eq(suppliers.tenantId, ctx.tenantId)));
  if (!sup) throw new BizError("Supplier not found");
  const [prod] = await tx.select().from(products).where(and(eq(products.id, i.productId), eq(products.tenantId, ctx.tenantId)));
  if (!prod) throw new BizError("Product not found");
  const fx = await resolveFx(tx, ctx, i.currency, tenant.baseCurrency, i.fxRate, i.purchaseDate);
  const t = computePurchaseTotals(i, fx);
  const reference = await nextSequence(tx, ctx, "PO");
  const lotNo = await nextSequence(tx, ctx, "LOT");
  const dueDate = i.dueDate ?? (sup.paymentTermsDays ? new Date(new Date(i.purchaseDate).getTime() + sup.paymentTermsDays * 86400000).toISOString().slice(0, 10) : null);
  const [p] = await tx.insert(purchases).values({
    tenantId: ctx.tenantId, reference, supplierId: i.supplierId, productId: i.productId, varietyName: i.varietyName ?? prod.defaultVariety, origin: i.origin ?? prod.origin,
    purchaseDate: i.purchaseDate, quantityKg: i.quantityKg, pricePerKg: i.pricePerKg, currency: i.currency, fxRate: fx, productAmount: t.productAmount,
    transportCost: i.transportCost ?? 0, loadingCost: i.loadingCost ?? 0, unloadingCost: i.unloadingCost ?? 0, commission: i.commission ?? 0, otherCosts: i.otherCosts ?? 0,
    totalAmount: t.total, totalAmountBase: t.totalBase, dueDate, notes: i.notes ?? null, createdBy: ctx.userId,
  }).returning();
  const [lot] = await tx.insert(purchaseLots).values({
    tenantId: ctx.tenantId, lotNo, purchaseId: p.id, supplierId: i.supplierId, productId: i.productId, varietyName: p.varietyName, origin: p.origin,
    grossKg: i.quantityKg, productCostBase: t.productBase, expensesCostBase: t.expensesBase, totalCostBase: t.totalBase,
    costPerKgBase: r4(t.totalBase / i.quantityKg),
  }).returning();
  await audit(tx, ctx, "create", "purchase", p.id, null, { reference, lotNo, totalBase: t.totalBase });
  if (i.initialPayment && i.initialPayment.amount > 0) await paySupplier(tx, ctx, { purchaseId: p.id, amount: i.initialPayment.amount, currency: i.currency, fxRate: fx, method: i.initialPayment.method, paidAt: i.purchaseDate });
  return { purchase: p, lot };
}

export async function paySupplier(tx: Tx, ctx: Ctx, i: { purchaseId: string; amount: number; currency: string; fxRate?: number | null; method: string; paidAt: string; notes?: string }) {
  if (i.amount <= 0) throw new BizError("Payment amount must be positive");
  const tenant = await getTenant(tx, ctx);
  const [p] = await tx.select().from(purchases).where(and(eq(purchases.id, i.purchaseId), eq(purchases.tenantId, ctx.tenantId))).for("update");
  if (!p) throw new BizError("Purchase not found");
  if (p.status === "cancelled") throw new BizError("Purchase is cancelled");
  const fx = await resolveFx(tx, ctx, i.currency, tenant.baseCurrency, i.fxRate, i.paidAt);
  const base = r4(i.amount * fx);
  const outstanding = r4(p.totalAmountBase - p.paidBase);
  if (base > outstanding + 0.01) throw new BizError(`Payment exceeds outstanding balance (${outstanding} ${tenant.baseCurrency})`);
  const reference = await nextSequence(tx, ctx, "PAY");
  const [pay] = await tx.insert(payments).values({
    tenantId: ctx.tenantId, reference, direction: "out", partyType: "supplier", partyId: p.supplierId, targetType: "purchase", targetId: p.id,
    amount: i.amount, currency: i.currency, fxRate: fx, amountBase: base, method: i.method, paidAt: i.paidAt, notes: i.notes ?? null, createdBy: ctx.userId,
  }).returning();
  const paid = r4(p.paidBase + base);
  await tx.update(purchases).set({ paidBase: paid, paymentStatus: paid >= p.totalAmountBase - 0.01 ? "paid" : "partial" }).where(eq(purchases.id, p.id));
  await audit(tx, ctx, "payment", "purchase", p.id, null, { reference, base });
  return pay;
}

export interface ReceptionInput {
  lotId: string; receivedKg: number; crateCount?: number; acceptedKg: number; rejectedKg?: number; damagedKg?: number;
  gradeId?: string | null; condition?: string | null; notes?: string | null; complete?: boolean;
}

/** Record physical reception of (part of) a lot. Accepted quantity enters inventory (receiving area) through the ledger. */
export async function receiveLot(tx: Tx, ctx: Ctx, i: ReceptionInput) {
  const [lot] = await tx.select().from(purchaseLots).where(and(eq(purchaseLots.id, i.lotId), eq(purchaseLots.tenantId, ctx.tenantId))).for("update");
  if (!lot) throw new BizError("Lot not found");
  if (lot.status === "cancelled") throw new BizError("Lot is cancelled");
  if (lot.status === "received" || lot.status === "closed") throw new BizError("Reception for this lot is already completed");
  const rejected = i.rejectedKg ?? 0, damaged = i.damagedKg ?? 0;
  if (i.receivedKg <= 0) throw new BizError("Received weight must be positive");
  if (i.acceptedKg < 0 || rejected < 0 || damaged < 0) throw new BizError("Quantities cannot be negative");
  if (Math.abs(i.acceptedKg + rejected + damaged - i.receivedKg) > 0.01) throw new BizError("Accepted + rejected + damaged must equal the received weight");
  const [prod] = await tx.select().from(products).where(eq(products.id, lot.productId));
  if (i.gradeId) {
    const [g] = await tx.select().from(grades).where(and(eq(grades.id, i.gradeId), eq(grades.tenantId, ctx.tenantId)));
    if (!g) throw new BizError("Grade not found");
  }
  const now = new Date();
  const newReceived = r3(lot.receivedKg + i.receivedKg);
  const costBasisKg = Math.max(lot.grossKg, newReceived);
  const receptionValue = r4(lot.totalCostBase * (i.receivedKg / costBasisKg));
  const [rec] = await tx.insert(receptions).values({
    tenantId: ctx.tenantId, lotId: lot.id, receivedKg: i.receivedKg, crateCount: i.crateCount ?? 0,
    avgKgPerCrate: i.crateCount ? r3(i.receivedKg / i.crateCount) : null, acceptedKg: i.acceptedKg, rejectedKg: rejected, damagedKg: damaged,
    gradeId: i.gradeId ?? null, condition: i.condition ?? null, notes: i.notes ?? null, receivedBy: ctx.userId,
  }).returning();
  await tx.insert(qualityInspections).values({ tenantId: ctx.tenantId, lotId: lot.id, receptionId: rec.id, gradeId: i.gradeId ?? null, result: i.acceptedKg === 0 ? "failed" : rejected + damaged > i.receivedKg * 0.1 ? "warning" : "passed", condition: i.condition ?? null, notes: i.notes ?? null, inspectedBy: ctx.userId });
  const group = randomUUID();
  if (i.acceptedKg > 0) {
    await post(tx, ctx, { txGroup: group, type: "reception", dim: { productId: lot.productId, lotId: lot.id, gradeId: i.gradeId ?? null }, qtyKg: i.acceptedKg, valueBase: receptionValue, refType: "reception", refId: rec.id, reason: "Purchase reception" });
  }
  // rejected/damaged are recorded as lot quantities (never entered into stock); their cost stays in the lot (absorbed by accepted stock)
  const accepted = r3(lot.acceptedKg + i.acceptedKg);
  const complete = i.complete !== false;
  const receivedAt = lot.receivedAt ?? now;
  const deadline = prod?.maxStorageDays ? new Date(receivedAt.getTime() + prod.maxStorageDays * 86400000).toISOString().slice(0, 10) : lot.storageDeadline;
  const postedShare = Math.min(1, newReceived / lot.grossKg);
  await tx.update(purchaseLots).set({
    receivedKg: newReceived, acceptedKg: accepted, rejectedKg: r3(lot.rejectedKg + rejected), damagedKg: r3(lot.damagedKg + damaged),
    status: complete ? "received" : "pending_reception", receivedAt, storageDeadline: deadline,
    costPerKgBase: accepted > 0 ? r4((lot.totalCostBase * postedShare) / accepted) : 0,
  }).where(eq(purchaseLots.id, lot.id));
  if (complete) await tx.update(purchases).set({ status: "received" }).where(eq(purchases.id, lot.purchaseId));
  await audit(tx, ctx, "receive", "purchase_lot", lot.id, null, { receivedKg: i.receivedKg, acceptedKg: i.acceptedKg, rejected, damaged });
  return rec;
}

export async function recordInspection(tx: Tx, ctx: Ctx, i: { lotId: string; gradeId?: string | null; result: "passed" | "warning" | "failed"; condition?: string; notes?: string }) {
  const [lot] = await tx.select().from(purchaseLots).where(and(eq(purchaseLots.id, i.lotId), eq(purchaseLots.tenantId, ctx.tenantId)));
  if (!lot) throw new BizError("Lot not found");
  const [ins] = await tx.insert(qualityInspections).values({ tenantId: ctx.tenantId, lotId: i.lotId, gradeId: i.gradeId ?? null, result: i.result, condition: i.condition ?? null, notes: i.notes ?? null, inspectedBy: ctx.userId }).returning();
  await tx.update(purchaseLots).set({ lastInspectionAt: new Date(), needsInspection: false }).where(eq(purchaseLots.id, i.lotId));
  await audit(tx, ctx, "inspect", "purchase_lot", i.lotId, null, { result: i.result });
  return ins;
}

export async function cancelPurchase(tx: Tx, ctx: Ctx, purchaseId: string) {
  const [p] = await tx.select().from(purchases).where(and(eq(purchases.id, purchaseId), eq(purchases.tenantId, ctx.tenantId))).for("update");
  if (!p) throw new BizError("Purchase not found");
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(receptions).innerJoin(purchaseLots, eq(purchaseLots.id, receptions.lotId)).where(eq(purchaseLots.purchaseId, purchaseId));
  if (n > 0) throw new BizError("A purchase with receptions cannot be cancelled");
  if (p.paidBase > 0) throw new BizError("A purchase with payments cannot be cancelled");
  await tx.update(purchases).set({ status: "cancelled" }).where(eq(purchases.id, purchaseId));
  await tx.update(purchaseLots).set({ status: "cancelled" }).where(eq(purchaseLots.purchaseId, purchaseId));
  await audit(tx, ctx, "cancel", "purchase", purchaseId);
}

export { r2 };
