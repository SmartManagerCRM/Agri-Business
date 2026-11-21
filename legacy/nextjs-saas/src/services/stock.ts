import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { coldRooms, inventoryBalances, purchaseLots, storageLocations } from "@/db/schema";
import { audit, BizError, type Ctx } from "./common";
import { move, post, type Dim } from "./inventory";
import { r4 } from "@/lib/money";

const dimOf = (b: typeof inventoryBalances.$inferSelect): Dim => ({
  stockKind: b.stockKind, productId: b.productId, lotId: b.lotId, gradeId: b.gradeId, coldRoomId: b.coldRoomId, locationId: b.locationId, crateId: b.crateId, packagingFormatId: b.packagingFormatId,
});

async function getBalance(tx: Tx, ctx: Ctx, id: string) {
  const [b] = await tx.select().from(inventoryBalances).where(and(eq(inventoryBalances.id, id), eq(inventoryBalances.tenantId, ctx.tenantId)));
  if (!b) throw new BizError("Stock record not found");
  return b;
}

async function assertPlacement(tx: Tx, ctx: Ctx, coldRoomId?: string | null, locationId?: string | null) {
  if (coldRoomId) {
    const [r] = await tx.select().from(coldRooms).where(and(eq(coldRooms.id, coldRoomId), eq(coldRooms.tenantId, ctx.tenantId)));
    if (!r) throw new BizError("Cold room not found");
    if (r.status !== "operational") throw new BizError(`Cold room ${r.name} is ${r.status}`);
  }
  if (locationId) {
    const [l] = await tx.select().from(storageLocations).where(and(eq(storageLocations.id, locationId), eq(storageLocations.tenantId, ctx.tenantId)));
    if (!l) throw new BizError("Storage location not found");
    if (coldRoomId && l.coldRoomId !== coldRoomId) throw new BizError("Location does not belong to the selected cold room");
  }
}

/** Move (part of) a stock balance to another cold room / location. Crate-held stock must be moved through its crate. */
export async function transferStock(tx: Tx, ctx: Ctx, i: { balanceId: string; kg: number; toColdRoomId: string | null; toLocationId?: string | null; reason?: string }) {
  const b = await getBalance(tx, ctx, i.balanceId);
  if (b.crateId) throw new BizError("This stock is in a crate. Transfer the crate instead.");
  if (b.stockKind === "finished") throw new BizError("Use units for finished goods transfers");
  await assertPlacement(tx, ctx, i.toColdRoomId, i.toLocationId);
  const to: Dim = { ...dimOf(b), coldRoomId: i.toColdRoomId, locationId: i.toLocationId ?? null };
  const type = b.coldRoomId === null ? "storage_in" : "transfer";
  const r = await move(tx, ctx, { type, from: dimOf(b), to, qtyKg: i.kg, reason: i.reason ?? (type === "storage_in" ? "Storage entry" : "Internal transfer") });
  await audit(tx, ctx, type, "inventory", b.id, null, { kg: i.kg, toColdRoomId: i.toColdRoomId });
  return r;
}

/** Record spoilage/loss/damage — permanently reduces stock, keeping the cost in the ledger as a loss. */
export async function writeOff(tx: Tx, ctx: Ctx, i: { balanceId: string; kg: number; type: "loss" | "damage"; reason: string }) {
  if (!i.reason?.trim()) throw new BizError("A reason is required");
  const b = await getBalance(tx, ctx, i.balanceId);
  if (i.kg <= 0) throw new BizError("Quantity must be positive");
  const units = b.stockKind === "finished" && b.qtyKg > 0 ? -(b.units * (i.kg / b.qtyKg)) : 0;
  const r = await post(tx, ctx, { txGroup: crypto.randomUUID(), type: i.type, dim: dimOf(b), qtyKg: -i.kg, units, reason: i.reason, refType: "writeoff" });
  await audit(tx, ctx, i.type, "inventory", b.id, null, { kg: i.kg, reason: i.reason });
  return r;
}

/** Manual withdrawal of stock (e.g. samples, internal use) with a mandatory reason. */
export async function withdraw(tx: Tx, ctx: Ctx, i: { balanceId: string; kg: number; reason: string }) {
  if (!i.reason?.trim()) throw new BizError("A reason is required");
  const b = await getBalance(tx, ctx, i.balanceId);
  const r = await post(tx, ctx, { txGroup: crypto.randomUUID(), type: "withdrawal", dim: dimOf(b), qtyKg: -i.kg, reason: i.reason, refType: "manual" });
  await audit(tx, ctx, "withdrawal", "inventory", b.id, null, { kg: i.kg, reason: i.reason });
  return r;
}

/** Inventory count correction. Never silent: needs a reason and is written to ledger + audit log. */
export async function adjustStock(tx: Tx, ctx: Ctx, i: { balanceId: string; newQtyKg: number; reason: string }) {
  if (!i.reason?.trim()) throw new BizError("A reason is required");
  if (i.newQtyKg < 0) throw new BizError("Quantity cannot be negative");
  const b = await getBalance(tx, ctx, i.balanceId);
  if (b.stockKind === "finished") throw new BizError("Adjust finished goods by units through packaging/loss operations");
  const delta = Math.round((i.newQtyKg - b.qtyKg) * 1000) / 1000;
  if (delta === 0) throw new BizError("No difference to adjust");
  let valueBase: number | undefined;
  if (delta > 0) {
    const [lot] = await tx.select().from(purchaseLots).where(eq(purchaseLots.id, b.lotId));
    const unit = b.qtyKg > 0 ? b.valueBase / b.qtyKg : (lot?.costPerKgBase ?? 0);
    valueBase = r4(delta * unit);
  }
  const r = await post(tx, ctx, { txGroup: crypto.randomUUID(), type: "adjustment", dim: dimOf(b), qtyKg: delta, valueBase, reason: i.reason, refType: "adjustment" });
  await audit(tx, ctx, "adjust", "inventory", b.id, { qtyKg: b.qtyKg }, { qtyKg: i.newQtyKg, reason: i.reason });
  return r;
}
