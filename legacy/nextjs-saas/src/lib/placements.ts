import { and, asc, eq, gt, or } from "drizzle-orm";
import type { Tx } from "@/db";
import { coldRooms, crates, grades, inventoryBalances, products, purchaseLots, storageLocations } from "@/db/schema";
import type { Ctx } from "@/services/common";
import type { Opt } from "@/components/Fields";

export async function loadPlacements(tx: Tx, ctx: Ctx, opts: { dock?: boolean } = {}): Promise<Opt[]> {
  const rooms = await tx.select().from(coldRooms).where(eq(coldRooms.tenantId, ctx.tenantId)).orderBy(asc(coldRooms.name));
  const locs = await tx.select().from(storageLocations).where(eq(storageLocations.tenantId, ctx.tenantId)).orderBy(asc(storageLocations.label));
  const out: Opt[] = [];
  if (opts.dock !== false) out.push({ value: "dock", label: "Receiving area (no cold room)" });
  for (const r of rooms) { out.push({ value: `room:${r.id}`, label: `${r.name} (whole room)${r.status !== "operational" ? ` — ${r.status}` : ""}` }); }
  for (const l of locs) out.push({ value: `loc:${l.id}`, label: l.label });
  return out;
}

export type BalanceRow = { id: string; label: string; lotId: string; lotNo: string; productId: string; product: string; grade: string | null; qtyKg: number; units: number; value: number; coldRoomId: string | null; room: string | null; crateId: string | null; crateCode: string | null; kind: "raw" | "finished" };

/** Stock balances with human labels (used by selects and the inventory table). */
export async function loadBalances(tx: Tx, ctx: Ctx, f: { lotId?: string; productId?: string; raw?: boolean; loose?: boolean } = {}): Promise<BalanceRow[]> {
  const conds = [eq(inventoryBalances.tenantId, ctx.tenantId), or(gt(inventoryBalances.qtyKg, 0.0005), gt(inventoryBalances.units, 0.0005))!];
  if (f.lotId) conds.push(eq(inventoryBalances.lotId, f.lotId));
  if (f.productId) conds.push(eq(inventoryBalances.productId, f.productId));
  const rows = await tx.select({ b: inventoryBalances, lotNo: purchaseLots.lotNo, product: products.name, grade: grades.name, room: coldRooms.name, crate: crates.code })
    .from(inventoryBalances).innerJoin(purchaseLots, eq(purchaseLots.id, inventoryBalances.lotId)).innerJoin(products, eq(products.id, inventoryBalances.productId))
    .leftJoin(grades, eq(grades.id, inventoryBalances.gradeId)).leftJoin(coldRooms, eq(coldRooms.id, inventoryBalances.coldRoomId)).leftJoin(crates, eq(crates.id, inventoryBalances.crateId))
    .where(and(...conds)).orderBy(asc(purchaseLots.receivedAt), asc(inventoryBalances.balanceKey));
  return rows.filter((r) => (!f.raw || r.b.stockKind === "raw") && (!f.loose || !r.b.crateId)).map((r) => ({
    id: r.b.id, lotId: r.b.lotId, lotNo: r.lotNo, productId: r.b.productId, product: r.product, grade: r.grade, qtyKg: r.b.qtyKg, units: r.b.units, value: r.b.valueBase, coldRoomId: r.b.coldRoomId, room: r.room,
    crateId: r.b.crateId, crateCode: r.crate, kind: r.b.stockKind,
    label: `${r.lotNo} · ${r.product}${r.grade ? ` · ${r.grade}` : ""} · ${r.room ?? "Receiving area"}${r.crate ? ` · ${r.crate}` : ""} — ${r.b.stockKind === "finished" ? `${r.b.units} units / ` : ""}${r.b.qtyKg} kg`,
  }));
}
