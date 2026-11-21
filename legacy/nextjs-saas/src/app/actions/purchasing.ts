"use server";
import { z } from "zod";
import { defineAction, zBool, zDate, zId, zNum, zOptDate, zOptId, zOptNum, zOptStr } from "@/lib/action";
import { cancelPurchase, createPurchase, paySupplier, receiveLot, recordInspection } from "@/services/purchasing";
import { saveFiles } from "./documents";

const unitQty = z.object({ qtyUnit: z.enum(["kg", "ton"]).default("kg"), priceUnit: z.enum(["kg", "ton"]).default("kg") });

export const createPurchaseAction = defineAction(
  z.object({
    supplierId: zId, productId: zId, varietyName: zOptStr, origin: zOptStr, purchaseDate: zDate, quantity: zNum.positive("Must be positive"), price: zNum.min(0), currency: z.string().length(3), fxRate: zOptNum,
    transportCost: zOptNum, loadingCost: zOptNum, unloadingCost: zOptNum, commission: zOptNum, otherCosts: zOptNum, dueDate: zOptDate, notes: zOptStr, initialPayment: zOptNum, paymentMethod: z.string().default("cash"),
  }).merge(unitQty),
  { perm: "purchases.manage", revalidate: ["/app/purchases", "/app/reception"] },
  async (i, tx, ctx) => {
    const quantityKg = i.qtyUnit === "ton" ? i.quantity * 1000 : i.quantity;
    const pricePerKg = i.priceUnit === "ton" ? i.price / 1000 : i.price;
    const { purchase } = await createPurchase(tx, ctx, {
      supplierId: i.supplierId, productId: i.productId, varietyName: i.varietyName, origin: i.origin, purchaseDate: i.purchaseDate, quantityKg, pricePerKg, currency: i.currency, fxRate: i.fxRate,
      transportCost: i.transportCost, loadingCost: i.loadingCost, unloadingCost: i.unloadingCost, commission: i.commission, otherCosts: i.otherCosts, dueDate: i.dueDate, notes: i.notes,
      initialPayment: i.initialPayment ? { amount: i.initialPayment, method: i.paymentMethod } : null,
    });
    return `/app/purchases/${purchase.id}`;
  },
);

export const paySupplierAction = defineAction(
  z.object({ purchaseId: zId, amount: zNum.positive("Must be positive"), currency: z.string().length(3), fxRate: zOptNum, method: z.string().min(1), paidAt: zDate, notes: zOptStr }),
  { perm: "finance.payments", revalidate: ["/app/purchases", "/app/finance"] },
  async (i, tx, ctx) => { await paySupplier(tx, ctx, i); return { message: "Payment recorded" }; },
);

export const cancelPurchaseAction = defineAction(z.object({ purchaseId: zId }), { perm: "purchases.manage" }, async (i, tx, ctx) => { await cancelPurchase(tx, ctx, i.purchaseId); return "/app/purchases"; });

export const receiveLotAction = defineAction(
  z.object({ lotId: zId, receivedKg: zNum.positive(), crateCount: zOptNum, acceptedKg: zNum.min(0), rejectedKg: zOptNum, damagedKg: zOptNum, gradeId: zOptId, condition: zOptStr, notes: zOptStr, complete: zBool, receivedUnit: z.enum(["kg", "ton"]).default("kg") }),
  { perm: "reception.manage", revalidate: ["/app/reception", "/app/lots", "/app/inventory"] },
  async (i, tx, ctx, _s, fd) => {
    const k = i.receivedUnit === "ton" ? 1000 : 1;
    const rec = await receiveLot(tx, ctx, { lotId: i.lotId, receivedKg: i.receivedKg * k, crateCount: i.crateCount, acceptedKg: i.acceptedKg * k, rejectedKg: (i.rejectedKg ?? 0) * k, damagedKg: (i.damagedKg ?? 0) * k, gradeId: i.gradeId, condition: i.condition, notes: i.notes, complete: i.complete });
    await saveFiles(tx, ctx.tenantId, ctx.userId, "reception", rec.id, fd.getAll("photos") as File[], "photo");
    return `/app/lots/${i.lotId}`;
  },
);

export const inspectionAction = defineAction(
  z.object({ lotId: zId, gradeId: zOptId, result: z.enum(["passed", "warning", "failed"]), condition: zOptStr, notes: zOptStr }),
  { perm: "reception.manage" },
  async (i, tx, ctx, _s, fd) => { const r = await recordInspection(tx, ctx, i); await saveFiles(tx, ctx.tenantId, ctx.userId, "lot", i.lotId, fd.getAll("photos") as File[], "photo"); void r; return { message: "Inspection recorded" }; },
);
