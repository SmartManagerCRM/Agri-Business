"use server";
import { z } from "zod";
import { defineAction, zDate, zId, zNum, zOptId, zOptNum, zOptStr } from "@/lib/action";
import { BizError } from "@/services/common";
import { createProcessing } from "@/services/processing";
import { createPackaging } from "@/services/packaging";

const arr = z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string().uuid()));
const toRoom = (v?: string) => (v && v.startsWith("room:") ? v.slice(5) : null);

export const createProcessingAction = defineAction(
  z.object({ productId: zId, processedAt: zDate, inputKg: zNum.positive(), inputGradeId: zOptId, lotIds: arr, lossKg: zOptNum, damagedKg: zOptNum, employees: zOptStr, expenseAmount: zOptNum, currency: z.string().length(3), fxRate: zOptNum, target: z.string().optional(), notes: zOptStr }),
  { perm: "processing.manage", feature: "packaging", revalidate: ["/app/processing", "/app/inventory"] },
  async (i, tx, ctx, _s, fd) => {
    const outputs: { gradeId: string; kg: number }[] = [];
    for (const [k, v] of fd.entries()) if (k.startsWith("out_") && typeof v === "string" && v.trim() !== "") { const kg = Number(v); if (!(kg >= 0)) throw new BizError("Output quantities must be numbers"); if (kg > 0) outputs.push({ gradeId: k.slice(4), kg }); }
    await createProcessing(tx, ctx, { productId: i.productId, processedAt: i.processedAt, employees: i.employees, notes: i.notes, expenseAmount: i.expenseAmount, currency: i.currency, fxRate: i.fxRate,
      auto: { kg: i.inputKg, gradeId: i.inputGradeId, lotIds: i.lotIds.length ? i.lotIds : undefined }, outputs, lossKg: i.lossKg, damagedKg: i.damagedKg, targetColdRoomId: toRoom(i.target) });
    return "/app/processing";
  },
);

export const createPackagingAction = defineAction(
  z.object({ productId: zId, gradeId: zOptId, formatId: zId, units: zNum.int("Whole units only").positive(), packagedAt: zDate, lotIds: arr, materialId: zOptId, materialQty: zOptNum, laborCost: zOptNum, processingCost: zOptNum, currency: z.string().length(3), fxRate: zOptNum, target: z.string().optional(), notes: zOptStr }),
  { perm: "packaging.manage", feature: "packaging", revalidate: ["/app/packaging", "/app/inventory"] },
  async (i, tx, ctx) => {
    await createPackaging(tx, ctx, { productId: i.productId, gradeId: i.gradeId, formatId: i.formatId, units: i.units, packagedAt: i.packagedAt, lotIds: i.lotIds.length ? i.lotIds : undefined, materialId: i.materialId, materialQty: i.materialQty,
      laborCost: i.laborCost, processingCost: i.processingCost, currency: i.currency, fxRate: i.fxRate, targetColdRoomId: toRoom(i.target), notes: i.notes });
    return "/app/packaging";
  },
);
