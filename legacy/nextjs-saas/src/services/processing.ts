import { and, eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { grades, inventoryBalances, processingLines, processingOperations, products } from "@/db/schema";
import { audit, BizError, getTenant, nextSequence, resolveFx, type Ctx } from "./common";
import { allocate, post, type AllocatePick, type Dim } from "./inventory";
import { r3, r4 } from "@/lib/money";

export interface ProcessingInput {
  productId: string; processedAt: string; employees?: string | null; notes?: string | null;
  expenseAmount?: number; currency?: string; fxRate?: number | null;
  /** explicit input picks (stock balances) */
  inputs?: { balanceId: string; kg: number }[];
  /** or let the system pick following FIFO/FEFO */
  auto?: { kg: number; gradeId?: string | null; lotIds?: string[] };
  outputs: { gradeId: string; kg: number }[];
  lossKg?: number; damagedKg?: number;
  targetColdRoomId?: string | null;
}

/**
 * Sort/grade/clean: consumes raw stock from one or many lots and produces graded stock.
 * Lot traceability is preserved by splitting every output pro-rata to the input contribution of each lot.
 * Input value + processing expense is carried into the output (losses are absorbed by the good output cost).
 */
export async function createProcessing(tx: Tx, ctx: Ctx, i: ProcessingInput) {
  const tenant = await getTenant(tx, ctx);
  const [prod] = await tx.select().from(products).where(and(eq(products.id, i.productId), eq(products.tenantId, ctx.tenantId)));
  if (!prod) throw new BizError("Product not found");
  if (!i.outputs.length) throw new BizError("At least one output grade is required");
  const loss = i.lossKg ?? 0, damaged = i.damagedKg ?? 0;
  if (loss < 0 || damaged < 0 || i.outputs.some((o) => o.kg <= 0)) throw new BizError("Quantities must be positive");
  const outKg = r3(i.outputs.reduce((s, o) => s + o.kg, 0));
  for (const o of i.outputs) { const [g] = await tx.select().from(grades).where(and(eq(grades.id, o.gradeId), eq(grades.tenantId, ctx.tenantId))); if (!g) throw new BizError("Output grade not found"); }

  // 1. resolve picks
  let picks: AllocatePick[] = [];
  if (i.inputs?.length) {
    for (const inp of i.inputs) {
      const [b] = await tx.select().from(inventoryBalances).where(and(eq(inventoryBalances.id, inp.balanceId), eq(inventoryBalances.tenantId, ctx.tenantId), eq(inventoryBalances.stockKind, "raw"))).for("update");
      if (!b) throw new BizError("Input stock not found");
      if (b.productId !== i.productId) throw new BizError("Input stock belongs to another product");
      if (inp.kg <= 0 || inp.kg > b.qtyKg + 0.0005) throw new BizError(`Input ${inp.kg} kg exceeds available ${b.qtyKg} kg`);
      picks.push({ balanceId: b.id, lotId: b.lotId, kg: inp.kg, units: 0, unitCostKg: b.qtyKg > 0 ? b.valueBase / b.qtyKg : 0, dim: { stockKind: "raw", productId: b.productId, lotId: b.lotId, gradeId: b.gradeId, coldRoomId: b.coldRoomId, locationId: b.locationId, crateId: b.crateId } });
    }
  } else if (i.auto) {
    picks = await allocate(tx, ctx, { strategy: tenant.allocationStrategy, productId: i.productId, qty: i.auto.kg, gradeId: i.auto.gradeId, lotIds: i.auto.lotIds });
  } else throw new BizError("Provide input stock");
  const inKg = r3(picks.reduce((s, p) => s + p.kg, 0));
  if (Math.abs(inKg - (outKg + loss + damaged)) > 0.01) throw new BizError(`Input (${inKg} kg) must equal outputs + losses + damaged (${r3(outKg + loss + damaged)} kg)`);

  const currency = i.currency ?? tenant.baseCurrency;
  const fx = await resolveFx(tx, ctx, currency, tenant.baseCurrency, i.fxRate, i.processedAt);
  const expenseBase = r4((i.expenseAmount ?? 0) * fx);
  const reference = await nextSequence(tx, ctx, "PRC");
  const [op] = await tx.insert(processingOperations).values({
    tenantId: ctx.tenantId, reference, productId: i.productId, processedAt: i.processedAt, employees: i.employees ?? null, expenseAmount: i.expenseAmount ?? 0, currency, fxRate: fx,
    expenseBase, inputKg: inKg, outputKg: outKg, lossKg: loss, damagedKg: damaged, targetColdRoomId: i.targetColdRoomId ?? null, notes: i.notes ?? null, createdBy: ctx.userId,
  }).returning();

  // 2. consume inputs (value leaves at average cost)
  const group = randomUUID();
  const perLot = new Map<string, { kg: number; value: number }>();
  for (const p of picks) {
    const r = await post(tx, ctx, { txGroup: group, type: "processing_in", dim: p.dim, qtyKg: -p.kg, refType: "processing", refId: op.id, reason: reference });
    const cur = perLot.get(p.lotId) ?? { kg: 0, value: 0 };
    cur.kg += p.kg; cur.value += -r.valueBase; perLot.set(p.lotId, cur);
    await tx.insert(processingLines).values({ tenantId: ctx.tenantId, operationId: op.id, direction: "input", lotId: p.lotId, gradeId: p.dim.gradeId ?? null, kg: p.kg, unitCostBase: r4(-r.valueBase / p.kg), valueBase: -r.valueBase });
  }

  // 3. produce outputs split per lot
  const lots = [...perLot.entries()];
  for (let li = 0; li < lots.length; li++) {
    const [lotId, agg] = lots[li];
    const share = agg.kg / inKg;
    const lotGoodKg = r3(outKg * share);
    const lotValue = r4(agg.value + expenseBase * share);
    const unit = lotGoodKg > 0 ? lotValue / lotGoodKg : 0;
    let valueLeft = lotValue, kgLeft = lotGoodKg;
    for (let oi = 0; oi < i.outputs.length; oi++) {
      const o = i.outputs[oi];
      const last = li === lots.length - 1;
      let kgPart = last ? r3(o.kg - lots.slice(0, li).reduce((s, [, a]) => s + r3(o.kg * (a.kg / inKg)), 0)) : r3(o.kg * share);
      if (kgPart <= 0) continue;
      const isLastOut = oi === i.outputs.length - 1;
      const v = isLastOut ? r4(valueLeft) : r4(unit * kgPart);
      valueLeft = r4(valueLeft - v); kgLeft = r3(kgLeft - kgPart);
      await post(tx, ctx, { txGroup: group, type: "processing_out", dim: { productId: i.productId, lotId, gradeId: o.gradeId, coldRoomId: i.targetColdRoomId ?? null }, qtyKg: kgPart, valueBase: v, refType: "processing", refId: op.id, reason: reference });
      await tx.insert(processingLines).values({ tenantId: ctx.tenantId, operationId: op.id, direction: "output", lotId, gradeId: o.gradeId, kg: kgPart, unitCostBase: r4(v / kgPart), valueBase: v });
    }
    if (loss > 0) await tx.insert(processingLines).values({ tenantId: ctx.tenantId, operationId: op.id, direction: "loss", lotId, kg: r3(loss * share), unitCostBase: r4(unit), valueBase: r4(loss * share * unit) });
    if (damaged > 0) await tx.insert(processingLines).values({ tenantId: ctx.tenantId, operationId: op.id, direction: "damaged", lotId, kg: r3(damaged * share), unitCostBase: r4(unit), valueBase: r4(damaged * share * unit) });
  }
  await audit(tx, ctx, "create", "processing", op.id, null, { reference, inKg, outKg, loss, damaged });
  return op;
}
export type { Dim };
