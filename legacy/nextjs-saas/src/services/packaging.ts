import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { grades, packagingFormats, packagingMaterials, packagingOperations, products } from "@/db/schema";
import { audit, BizError, getTenant, nextSequence, resolveFx, type Ctx } from "./common";
import { allocate, post } from "./inventory";
import { r3, r4 } from "@/lib/money";

export interface PackagingInput {
  productId: string; gradeId?: string | null; formatId: string; units: number; packagedAt: string;
  materialId?: string | null; materialQty?: number; packagingType?: string | null;
  /** additional costs in `currency` */
  laborCost?: number; processingCost?: number; currency?: string; fxRate?: number | null;
  lotIds?: string[]; targetColdRoomId?: string | null; notes?: string | null;
}

/** Packs graded stock into finished goods (e.g. 200 cartons × 5 kg). Creates a separate finished-goods balance per lot. */
export async function createPackaging(tx: Tx, ctx: Ctx, i: PackagingInput) {
  if (!Number.isInteger(i.units) || i.units <= 0) throw new BizError("Number of units must be a positive integer");
  const tenant = await getTenant(tx, ctx);
  const [prod] = await tx.select().from(products).where(and(eq(products.id, i.productId), eq(products.tenantId, ctx.tenantId)));
  if (!prod) throw new BizError("Product not found");
  const [fmt] = await tx.select().from(packagingFormats).where(and(eq(packagingFormats.id, i.formatId), eq(packagingFormats.tenantId, ctx.tenantId)));
  if (!fmt) throw new BizError("Packaging format not found");
  if (i.gradeId) { const [g] = await tx.select().from(grades).where(and(eq(grades.id, i.gradeId), eq(grades.tenantId, ctx.tenantId))); if (!g) throw new BizError("Grade not found"); }
  const inputKg = r3(i.units * fmt.netKg);
  const picks = await allocate(tx, ctx, { strategy: tenant.allocationStrategy, productId: i.productId, gradeId: i.gradeId, qty: inputKg, lotIds: i.lotIds, multipleOf: fmt.netKg });

  const currency = i.currency ?? tenant.baseCurrency;
  const fx = await resolveFx(tx, ctx, currency, tenant.baseCurrency, i.fxRate, i.packagedAt);
  const laborBase = r4((i.laborCost ?? 0) * fx), procBase = r4((i.processingCost ?? 0) * fx);
  let materialBase = 0;
  if (i.materialId) {
    const [m] = await tx.select().from(packagingMaterials).where(and(eq(packagingMaterials.id, i.materialId), eq(packagingMaterials.tenantId, ctx.tenantId))).for("update");
    if (!m) throw new BizError("Packaging material not found");
    const q = i.materialQty ?? i.units;
    if (m.stockQty + 0.0005 < q) throw new BizError(`Insufficient packaging material: ${m.stockQty} ${m.unit} in stock, ${q} needed`);
    await tx.update(packagingMaterials).set({ stockQty: r3(m.stockQty - q) }).where(eq(packagingMaterials.id, m.id));
    materialBase = r4(q * m.unitCost);
  }
  const reference = await nextSequence(tx, ctx, "PKG");
  const group = randomUUID();

  // consume raw stock; aggregate by lot+grade
  const agg = new Map<string, { lotId: string; gradeId: string | null; kg: number; value: number }>();
  let inputValue = 0;
  const [op] = await tx.insert(packagingOperations).values({
    tenantId: ctx.tenantId, reference, productId: i.productId, gradeId: i.gradeId ?? null, formatId: fmt.id, materialId: i.materialId ?? null, packagingType: i.packagingType ?? fmt.packagingType,
    packagedAt: i.packagedAt, units: i.units, netKgPerUnit: fmt.netKg, inputKg, targetColdRoomId: i.targetColdRoomId ?? null, notes: i.notes ?? null, createdBy: ctx.userId,
  }).returning();
  for (const p of picks) {
    const r = await post(tx, ctx, { txGroup: group, type: "packaging_in", dim: p.dim, qtyKg: -p.kg, refType: "packaging", refId: op.id, reason: reference });
    const k = `${p.lotId}|${p.dim.gradeId ?? "-"}`;
    const cur = agg.get(k) ?? { lotId: p.lotId, gradeId: p.dim.gradeId ?? null, kg: 0, value: 0 };
    cur.kg += p.kg; cur.value += -r.valueBase; agg.set(k, cur); inputValue += -r.valueBase;
  }
  const extra = r4(materialBase + laborBase + procBase);
  const totalCost = r4(inputValue + extra);
  const rows = [...agg.values()];
  let valueLeft = totalCost;
  for (let n = 0; n < rows.length; n++) {
    const a = rows[n];
    const units = Math.round(a.kg / fmt.netKg);
    const v = n === rows.length - 1 ? valueLeft : r4(a.value + extra * (a.kg / inputKg));
    valueLeft = r4(valueLeft - v);
    await post(tx, ctx, { txGroup: group, type: "packaging_out", dim: { stockKind: "finished", productId: i.productId, lotId: a.lotId, gradeId: a.gradeId, coldRoomId: i.targetColdRoomId ?? null, packagingFormatId: fmt.id }, qtyKg: r3(units * fmt.netKg), units, valueBase: v, refType: "packaging", refId: op.id, reason: reference });
  }
  const [done] = await tx.update(packagingOperations).set({
    inputValueBase: r4(inputValue), materialCostBase: materialBase, laborCostBase: laborBase, processingCostBase: procBase, totalCostBase: totalCost,
    costPerKgBase: r4(totalCost / inputKg), costPerUnitBase: r4(totalCost / i.units),
  }).where(eq(packagingOperations.id, op.id)).returning();
  await audit(tx, ctx, "create", "packaging", op.id, null, { reference, units: i.units, totalCost });
  return done;
}
