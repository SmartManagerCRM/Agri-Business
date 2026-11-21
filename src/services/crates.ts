import { and, eq, gt, inArray } from "drizzle-orm";
import { randomBytes, randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { coldRooms, crateMovements, crates, crateTypes, inventoryBalances, purchaseLots, storageLocations } from "@/db/schema";
import { audit, BizError, nextSequence, type Ctx } from "./common";
import { move, post, type Dim } from "./inventory";

export type CrateStatus = "empty" | "occupied" | "reserved" | "cleaning" | "damaged" | "maintenance" | "lost";

export async function createCrates(tx: Tx, ctx: Ctx, i: { typeId: string; count: number }) {
  if (i.count < 1 || i.count > 500) throw new BizError("Count must be between 1 and 500");
  const [t] = await tx.select().from(crateTypes).where(and(eq(crateTypes.id, i.typeId), eq(crateTypes.tenantId, ctx.tenantId)));
  if (!t) throw new BizError("Crate type not found");
  const out = [];
  for (let n = 0; n < i.count; n++) {
    const code = await nextSequence(tx, ctx, "CRATE", { yearly: false });
    const [c] = await tx.insert(crates).values({ tenantId: ctx.tenantId, code, typeId: t.id, qrToken: randomBytes(16).toString("hex") }).returning();
    await tx.insert(crateMovements).values({ tenantId: ctx.tenantId, crateId: c.id, type: "created", toStatus: "empty", userId: ctx.userId });
    out.push(c);
  }
  await audit(tx, ctx, "create", "crates", null, null, { count: i.count, type: t.name });
  return out;
}

async function lockCrate(tx: Tx, ctx: Ctx, crateId: string) {
  const [c] = await tx.select().from(crates).where(and(eq(crates.id, crateId), eq(crates.tenantId, ctx.tenantId))).for("update");
  if (!c) throw new BizError("Crate not found");
  return c;
}

async function placement(tx: Tx, ctx: Ctx, coldRoomId?: string | null, locationId?: string | null) {
  if (locationId) {
    const [l] = await tx.select().from(storageLocations).where(and(eq(storageLocations.id, locationId), eq(storageLocations.tenantId, ctx.tenantId)));
    if (!l) throw new BizError("Storage location not found");
    return { coldRoomId: l.coldRoomId, locationId: l.id };
  }
  if (coldRoomId) {
    const [r] = await tx.select().from(coldRooms).where(and(eq(coldRooms.id, coldRoomId), eq(coldRooms.tenantId, ctx.tenantId)));
    if (!r) throw new BizError("Cold room not found");
    if (r.status !== "operational") throw new BizError(`Cold room ${r.name} is ${r.status}`);
    return { coldRoomId: r.id, locationId: null };
  }
  return { coldRoomId: null, locationId: null };
}

/** Load product from a lot's loose stock into a crate. Capacity and consistency are enforced by the inventory ledger. */
export async function loadCrate(tx: Tx, ctx: Ctx, i: { crateId: string; lotId: string; gradeId?: string | null; kg: number; fromColdRoomId?: string | null; fromLocationId?: string | null; toColdRoomId?: string | null; toLocationId?: string | null }) {
  const c = await lockCrate(tx, ctx, i.crateId);
  if (i.kg <= 0) throw new BizError("Weight must be positive");
  const [lot] = await tx.select().from(purchaseLots).where(and(eq(purchaseLots.id, i.lotId), eq(purchaseLots.tenantId, ctx.tenantId)));
  if (!lot) throw new BizError("Lot not found");
  // an occupied crate stays where it is
  const dest = c.netKg > 0 ? { coldRoomId: c.coldRoomId, locationId: c.locationId } : await placement(tx, ctx, i.toColdRoomId, i.toLocationId);
  if (c.netKg > 0 && (i.toColdRoomId !== undefined && i.toColdRoomId !== c.coldRoomId && i.toColdRoomId !== null)) throw new BizError("Crate already holds product in another place; transfer it first");
  const gradeId = c.netKg > 0 ? c.gradeId : (i.gradeId ?? null);
  const from: Dim = { productId: lot.productId, lotId: lot.id, gradeId, coldRoomId: i.fromColdRoomId ?? null, locationId: i.fromLocationId ?? null };
  const to: Dim = { productId: lot.productId, lotId: lot.id, gradeId, crateId: c.id, ...dest };
  const r = await move(tx, ctx, { type: "storage_in", from, to, qtyKg: i.kg, reason: `Loaded into ${c.code}`, refType: "crate", refId: c.id });
  await audit(tx, ctx, "load", "crate", c.id, null, { kg: i.kg, lot: lot.lotNo });
  return r;
}

/** Unload part/all of a crate back to loose stock (same lot & grade) at a location. */
export async function unloadCrate(tx: Tx, ctx: Ctx, i: { crateId: string; kg?: number; toColdRoomId?: string | null; toLocationId?: string | null }) {
  const c = await lockCrate(tx, ctx, i.crateId);
  if (c.netKg <= 0 || !c.lotId || !c.productId) throw new BizError("Crate is empty");
  const kg = i.kg ?? c.netKg;
  if (kg <= 0 || kg > c.netKg + 0.0005) throw new BizError(`Cannot unload ${kg} kg from a crate holding ${c.netKg} kg`);
  const dest = i.toColdRoomId === undefined && i.toLocationId === undefined ? { coldRoomId: c.coldRoomId, locationId: c.locationId } : await placement(tx, ctx, i.toColdRoomId, i.toLocationId);
  const from: Dim = { productId: c.productId, lotId: c.lotId, gradeId: c.gradeId, coldRoomId: c.coldRoomId, locationId: c.locationId, crateId: c.id };
  const to: Dim = { productId: c.productId, lotId: c.lotId, gradeId: c.gradeId, ...dest };
  const r = await move(tx, ctx, { type: "transfer", from, to, qtyKg: Math.min(kg, c.netKg), reason: `Unloaded from ${c.code}`, refType: "crate", refId: c.id });
  await audit(tx, ctx, "unload", "crate", c.id, null, { kg });
  return r;
}

/** Move a crate (with its content) to another location. */
export async function transferCrate(tx: Tx, ctx: Ctx, i: { crateId: string; toColdRoomId?: string | null; toLocationId?: string | null; note?: string }) {
  const c = await lockCrate(tx, ctx, i.crateId);
  if (["lost", "damaged", "maintenance", "cleaning"].includes(c.status) && c.netKg > 0) throw new BizError(`Crate is ${c.status}`);
  const dest = await placement(tx, ctx, i.toColdRoomId, i.toLocationId);
  if (dest.coldRoomId === c.coldRoomId && dest.locationId === c.locationId) throw new BizError("Crate is already at that location");
  const fromLoc = { coldRoomId: c.coldRoomId, locationId: c.locationId };
  if (c.netKg > 0 && c.lotId && c.productId) {
    const from: Dim = { productId: c.productId, lotId: c.lotId, gradeId: c.gradeId, crateId: c.id, ...fromLoc };
    const to: Dim = { ...from, ...dest };
    await move(tx, ctx, { type: "transfer", from, to, qtyKg: c.netKg, reason: `Crate ${c.code} transferred`, refType: "crate", refId: c.id, crateSync: false });
  }
  await tx.update(crates).set({ ...dest, lastSeenAt: new Date() }).where(eq(crates.id, c.id));
  await tx.insert(crateMovements).values({
    tenantId: ctx.tenantId, crateId: c.id, type: "transfer", fromStatus: c.status, toStatus: c.status, fromColdRoomId: fromLoc.coldRoomId, fromLocationId: fromLoc.locationId,
    toColdRoomId: dest.coldRoomId, toLocationId: dest.locationId, lotId: c.lotId, productId: c.productId, kg: c.netKg, note: i.note ?? null, userId: ctx.userId,
  });
  await audit(tx, ctx, "transfer", "crate", c.id, null, dest);
}

export async function setCrateStatus(tx: Tx, ctx: Ctx, i: { crateId: string; status: CrateStatus; note?: string }) {
  const c = await lockCrate(tx, ctx, i.crateId);
  if (c.status === i.status) throw new BizError(`Crate is already ${i.status}`);
  if (c.netKg > 0) {
    if (i.status === "lost") {
      // contents are written off as a loss through the ledger
      await post(tx, ctx, { txGroup: randomUUID(), type: "loss", dim: { productId: c.productId!, lotId: c.lotId!, gradeId: c.gradeId, coldRoomId: c.coldRoomId, locationId: c.locationId, crateId: c.id }, qtyKg: -c.netKg, reason: `Crate ${c.code} reported lost: ${i.note ?? ""}`, refType: "crate", refId: c.id });
    } else if (i.status !== "reserved" && i.status !== "occupied") {
      throw new BizError("Unload the crate before changing its status");
    }
  }
  if (i.status === "occupied" && c.netKg <= 0) throw new BizError("An empty crate cannot be marked occupied");
  const [fresh] = await tx.select().from(crates).where(eq(crates.id, c.id));
  await tx.update(crates).set({ status: i.status, lastSeenAt: i.status === "lost" ? fresh.lastSeenAt : new Date(), ...(i.status === "lost" ? { coldRoomId: null, locationId: null } : {}) }).where(eq(crates.id, c.id));
  await tx.insert(crateMovements).values({
    tenantId: ctx.tenantId, crateId: c.id, type: i.status === "cleaning" ? "clean" : i.status === "lost" ? "lost" : c.status === "lost" ? "found" : "status",
    fromStatus: c.status, toStatus: i.status, note: i.note ?? null, userId: ctx.userId,
  });
  await audit(tx, ctx, "status", "crate", c.id, { status: c.status }, { status: i.status });
}

/** Cleaning cycle completion: cleaning → empty */
export async function finishCleaning(tx: Tx, ctx: Ctx, crateId: string, note?: string) {
  const c = await lockCrate(tx, ctx, crateId);
  if (c.status !== "cleaning") throw new BizError("Crate is not under cleaning");
  await setCrateStatus(tx, ctx, { crateId, status: "empty", note: note ?? "Cleaning completed" });
}

export async function findCrateByToken(tx: Tx, ctx: Ctx, tokenOrCode: string) {
  const t = tokenOrCode.trim();
  const code = t.match(/CRATE-\d+/i)?.[0]?.toUpperCase();
  const token = t.split("/").pop()?.split("?")[0] ?? t;
  const rows = await tx.select().from(crates).where(and(eq(crates.tenantId, ctx.tenantId), code ? eq(crates.code, code) : eq(crates.qrToken, token)));
  const c = rows[0];
  if (!c) throw new BizError("Crate not found for this code");
  await tx.update(crates).set({ lastSeenAt: new Date() }).where(eq(crates.id, c.id));
  return c;
}

export async function crateCounts(tx: Tx, ctx: Ctx) {
  const rows = await tx.select({ status: crates.status }).from(crates).where(eq(crates.tenantId, ctx.tenantId));
  const out: Record<string, number> = { empty: 0, occupied: 0, reserved: 0, cleaning: 0, damaged: 0, maintenance: 0, lost: 0, total: rows.length };
  for (const r of rows) out[r.status]++;
  return out;
}
export { gt, inArray, inventoryBalances };
