"use server";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { inventoryBalances, storageLocations } from "@/db/schema";
import { defineAction, zId, zNum, zOptId, zOptNum, zOptStr } from "@/lib/action";
import { BizError } from "@/services/common";
import { adjustStock, transferStock, withdraw, writeOff } from "@/services/stock";
import { createCrates, finishCleaning, loadCrate, setCrateStatus, transferCrate, unloadCrate } from "@/services/crates";
import { recordTemperature } from "@/services/alerts";
import type { Tx } from "@/db";

async function place(tx: Tx, tenantId: string, v?: string) {
  // placement select values: "dock" | "room:<id>" | "loc:<id>"
  if (!v || v === "dock") return { coldRoomId: null as string | null, locationId: null as string | null };
  if (v.startsWith("room:")) return { coldRoomId: v.slice(5), locationId: null };
  if (v.startsWith("loc:")) {
    const [l] = await tx.select().from(storageLocations).where(and(eq(storageLocations.id, v.slice(4)), eq(storageLocations.tenantId, tenantId)));
    if (!l) throw new BizError("Storage location not found");
    return { coldRoomId: l.coldRoomId, locationId: l.id };
  }
  throw new BizError("Invalid placement");
}
const placement = z.string().optional();

export const storeStockAction = defineAction(z.object({ balanceId: zId, kg: zNum.positive(), to: z.string().min(1, "Select a destination"), reason: zOptStr }), { perm: "inventory.manage", revalidate: ["/app/inventory", "/app/warehouses"] },
  async (i, tx, ctx) => { const p = await place(tx, ctx.tenantId, i.to); await transferStock(tx, ctx, { balanceId: i.balanceId, kg: i.kg, toColdRoomId: p.coldRoomId, toLocationId: p.locationId, reason: i.reason }); return { message: "Stock moved" }; });

export const writeOffAction = defineAction(z.object({ balanceId: zId, kg: zNum.positive(), type: z.enum(["loss", "damage"]), reason: z.string().min(2, "A reason is required") }), { perm: "inventory.manage" },
  async (i, tx, ctx) => { await writeOff(tx, ctx, i); return { message: "Loss recorded" }; });

export const withdrawAction = defineAction(z.object({ balanceId: zId, kg: zNum.positive(), reason: z.string().min(2, "A reason is required") }), { perm: "inventory.manage" },
  async (i, tx, ctx) => { await withdraw(tx, ctx, i); return { message: "Withdrawal recorded" }; });

export const adjustAction = defineAction(z.object({ balanceId: zId, newQtyKg: zNum.min(0), reason: z.string().min(2, "A reason is required") }), { perm: "inventory.adjust" },
  async (i, tx, ctx) => { await adjustStock(tx, ctx, i); return { message: "Adjustment recorded" }; });

export const createCratesAction = defineAction(z.object({ typeId: zId, count: zNum.int().min(1).max(500) }), { perm: "crates.manage", feature: "crates", revalidate: ["/app/crates"] },
  async (i, tx, ctx) => { await createCrates(tx, ctx, i); return "/app/crates"; });

export const loadCrateAction = defineAction(z.object({ crateId: zId, balanceId: zId, kg: zNum.positive(), to: placement }), { perm: "crates.manage", feature: "crates", revalidate: ["/app/crates", "/app/inventory"] },
  async (i, tx, ctx) => {
    const [b] = await tx.select().from(inventoryBalances).where(and(eq(inventoryBalances.id, i.balanceId), eq(inventoryBalances.tenantId, ctx.tenantId)));
    if (!b || b.crateId || b.stockKind !== "raw") throw new BizError("Choose loose raw stock to load");
    const p = await place(tx, ctx.tenantId, i.to);
    await loadCrate(tx, ctx, { crateId: i.crateId, lotId: b.lotId, gradeId: b.gradeId, kg: i.kg, fromColdRoomId: b.coldRoomId, fromLocationId: b.locationId, toColdRoomId: p.coldRoomId, toLocationId: p.locationId });
    return { message: "Crate loaded" };
  });

export const unloadCrateAction = defineAction(z.object({ crateId: zId, kg: zOptNum, to: placement }), { perm: "crates.manage", feature: "crates" },
  async (i, tx, ctx) => { const p = i.to ? await place(tx, ctx.tenantId, i.to) : undefined; await unloadCrate(tx, ctx, { crateId: i.crateId, kg: i.kg, ...(p ? { toColdRoomId: p.coldRoomId, toLocationId: p.locationId } : {}) }); return { message: "Crate unloaded" }; });

export const transferCrateAction = defineAction(z.object({ crateId: zId, to: z.string().min(1, "Select a destination"), note: zOptStr }), { perm: "crates.manage", feature: "crates" },
  async (i, tx, ctx) => { const p = await place(tx, ctx.tenantId, i.to); await transferCrate(tx, ctx, { crateId: i.crateId, toColdRoomId: p.coldRoomId, toLocationId: p.locationId, note: i.note }); return { message: "Crate transferred" }; });

export const crateStatusAction = defineAction(z.object({ crateId: zId, status: z.enum(["empty", "occupied", "reserved", "cleaning", "damaged", "maintenance", "lost"]), note: zOptStr }), { perm: "crates.manage", feature: "crates" },
  async (i, tx, ctx) => { await setCrateStatus(tx, ctx, i); return { message: "Status updated" }; });

export const finishCleaningAction = defineAction(z.object({ crateId: zId }), { perm: "crates.manage", feature: "crates" }, async (i, tx, ctx) => { await finishCleaning(tx, ctx, i.crateId); return { message: "Cleaning completed" }; });

export const temperatureAction = defineAction(z.object({ coldRoomId: zId, temperature: zNum, humidity: zNum.min(0).max(100).optional() }), { perm: "warehouses.manage" },
  async (i, tx, ctx) => { await recordTemperature(tx, ctx, { coldRoomId: i.coldRoomId, temperature: i.temperature, humidity: i.humidity ?? null }); return { message: "Reading recorded" }; });
export { zOptId };
