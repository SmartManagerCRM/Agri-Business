import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { crateMovements, crates, crateTypes, inventoryBalances, inventoryTransactions, purchaseLots } from "@/db/schema";
import { BizError, type Ctx } from "./common";
import { r3, r4 } from "@/lib/money";

export type LedgerType =
  | "reception" | "storage_in" | "transfer" | "withdrawal" | "processing_in" | "processing_out" | "packaging_in"
  | "packaging_out" | "sale_dispatch" | "loss" | "damage" | "adjustment";

export interface Dim {
  stockKind?: "raw" | "finished";
  productId: string;
  lotId: string;
  gradeId?: string | null;
  coldRoomId?: string | null;
  locationId?: string | null;
  crateId?: string | null;
  packagingFormatId?: string | null;
}

export const balanceKey = (d: Dim) =>
  [d.stockKind ?? "raw", d.lotId, d.gradeId ?? "-", d.coldRoomId ?? "-", d.locationId ?? "-", d.crateId ?? "-", d.packagingFormatId ?? "-"].join("|");

export interface PostOpts {
  txGroup: string;
  type: LedgerType;
  dim: Dim;
  qtyKg: number; // signed
  units?: number; // signed
  /** signed value; when omitted for a negative delta the value leaves at the balance's average cost, for positive it must be given */
  valueBase?: number;
  refType?: string; refId?: string; reason?: string;
  /** set false when the caller manages the crate row itself (crate-to-crate-location transfer) */
  crateSync?: boolean;
}

const EPS = 0.0005;

/** The ONLY function that changes stock. Writes an immutable ledger row and updates the balance atomically. */
export async function post(tx: Tx, ctx: Ctx, o: PostOpts): Promise<{ valueBase: number; balanceId: string }> {
  const d = o.dim;
  const key = balanceKey(d);
  const qty = r3(o.qtyKg);
  const units = r3(o.units ?? 0);
  if (Math.abs(qty) < EPS && Math.abs(units) < EPS) throw new BizError("Quantity must not be zero");

  // lock or create the balance row
  await tx.insert(inventoryBalances).values({
    tenantId: ctx.tenantId, balanceKey: key, stockKind: d.stockKind ?? "raw", productId: d.productId, gradeId: d.gradeId ?? null,
    lotId: d.lotId, coldRoomId: d.coldRoomId ?? null, locationId: d.locationId ?? null, crateId: d.crateId ?? null,
    packagingFormatId: d.packagingFormatId ?? null,
  }).onConflictDoNothing();
  const [bal] = await tx.select().from(inventoryBalances)
    .where(and(eq(inventoryBalances.tenantId, ctx.tenantId), eq(inventoryBalances.balanceKey, key))).for("update");

  let value: number;
  if (o.valueBase !== undefined) value = r4(o.valueBase);
  else if (qty < 0 || units < 0) {
    const basis = (d.stockKind === "finished" && units !== 0) ? (bal.units > EPS ? units / bal.units : 0) : (bal.qtyKg > EPS ? qty / bal.qtyKg : 0);
    // basis is negative ratio; value leaving = ratio * total value
    value = r4(basis * bal.valueBase);
  } else throw new BizError("A value is required for stock entering inventory");

  const newQty = r3(bal.qtyKg + qty), newUnits = r3(bal.units + units);
  if (newQty < -EPS || newUnits < -EPS) {
    throw new BizError(`Insufficient stock: only ${bal.qtyKg} kg${d.stockKind === "finished" ? ` / ${bal.units} units` : ""} available, ${Math.abs(qty)} kg requested`);
  }
  // the last unit out takes the remaining value to avoid rounding residue
  let newValue = r4(bal.valueBase + value);
  if (newQty <= EPS && newUnits <= EPS) { value = r4(value - newValue); newValue = 0; }

  await tx.update(inventoryBalances).set({ qtyKg: Math.max(0, newQty), units: Math.max(0, newUnits), valueBase: newValue, updatedAt: new Date() }).where(eq(inventoryBalances.id, bal.id));
  await tx.insert(inventoryTransactions).values({
    tenantId: ctx.tenantId, txGroup: o.txGroup, type: o.type, stockKind: d.stockKind ?? "raw", productId: d.productId, gradeId: d.gradeId ?? null,
    lotId: d.lotId, coldRoomId: d.coldRoomId ?? null, locationId: d.locationId ?? null, crateId: d.crateId ?? null,
    packagingFormatId: d.packagingFormatId ?? null, qtyKg: qty, units, valueBase: value, refType: o.refType ?? null, refId: o.refId ?? null,
    reason: o.reason ?? null, userId: ctx.userId,
  });

  if (d.crateId && (d.stockKind ?? "raw") === "raw" && o.crateSync !== false) await syncCrate(tx, ctx, d, qty, o);
  return { valueBase: value, balanceId: bal.id };
}

/** Keeps the crate asset row consistent with the crate's stock balance. */
async function syncCrate(tx: Tx, ctx: Ctx, d: Dim, deltaKg: number, o: PostOpts) {
  const [c] = await tx.select().from(crates).where(and(eq(crates.tenantId, ctx.tenantId), eq(crates.id, d.crateId!))).for("update");
  if (!c) throw new BizError("Crate not found");
  const [type] = await tx.select().from(crateTypes).where(eq(crateTypes.id, c.typeId));
  const newNet = r3(c.netKg + deltaKg);
  if (deltaKg > 0) {
    if (!["empty", "occupied", "reserved"].includes(c.status)) throw new BizError(`Crate ${c.code} is ${c.status} and cannot be loaded`);
    if (c.netKg > EPS && (c.lotId !== d.lotId || (c.gradeId ?? null) !== (d.gradeId ?? null) || c.productId !== d.productId))
      throw new BizError(`Crate ${c.code} already holds a different lot/grade. Unload it first.`);
    if (newNet > type.maxKg + EPS) throw new BizError(`Crate ${c.code} capacity exceeded: ${newNet} kg > ${type.maxKg} kg maximum`);
  }
  if (newNet < -EPS) throw new BizError(`Crate ${c.code} holds only ${c.netKg} kg`);
  const toEmpty = newNet <= EPS;
  await tx.update(crates).set(toEmpty
    ? { netKg: 0, status: "empty", productId: null, lotId: null, gradeId: null, coldRoomId: d.coldRoomId ?? c.coldRoomId, locationId: d.locationId ?? c.locationId, loadedAt: null, lastSeenAt: new Date() }
    : { netKg: newNet, status: "occupied", productId: d.productId, lotId: d.lotId, gradeId: d.gradeId ?? null, coldRoomId: d.coldRoomId ?? null, locationId: d.locationId ?? null, loadedAt: c.loadedAt ?? new Date(), lastSeenAt: new Date() })
    .where(eq(crates.id, c.id));
  await tx.insert(crateMovements).values({
    tenantId: ctx.tenantId, crateId: c.id, type: deltaKg > 0 ? "load" : "unload", fromStatus: c.status, toStatus: toEmpty ? "empty" : "occupied",
    toColdRoomId: d.coldRoomId ?? null, toLocationId: d.locationId ?? null, lotId: d.lotId, productId: d.productId, kg: Math.abs(deltaKg),
    note: o.reason ?? o.type, userId: ctx.userId,
  });
}

/** Move stock between two dimensions at average cost (storage entry, internal transfer, crate load/unload). */
export async function move(tx: Tx, ctx: Ctx, o: { txGroup?: string; type: "storage_in" | "transfer"; from: Dim; to: Dim; qtyKg: number; units?: number; reason?: string; refType?: string; refId?: string; crateSync?: boolean }) {
  const g = o.txGroup ?? randomUUID();
  if (o.qtyKg <= 0) throw new BizError("Quantity must be positive");
  if (balanceKey(o.from) === balanceKey(o.to)) throw new BizError("Source and destination are identical");
  const out = await post(tx, ctx, { txGroup: g, type: o.type, dim: o.from, qtyKg: -o.qtyKg, units: o.units ? -o.units : 0, reason: o.reason, refType: o.refType, refId: o.refId, crateSync: o.crateSync });
  await post(tx, ctx, { txGroup: g, type: o.type, dim: o.to, qtyKg: o.qtyKg, units: o.units ?? 0, valueBase: -out.valueBase, reason: o.reason, refType: o.refType, refId: o.refId, crateSync: o.crateSync });
  return { txGroup: g, valueBase: -out.valueBase };
}

export interface AllocatePick { balanceId: string; dim: Dim; lotId: string; kg: number; units: number; unitCostKg: number; }

/**
 * Pick stock for an outgoing operation following FIFO (oldest reception first) or FEFO (earliest storage deadline first).
 * Locks the chosen balances. `qty` is in kg for raw stock and in units for finished goods.
 */
export async function allocate(tx: Tx, ctx: Ctx, o: {
  strategy: "FIFO" | "FEFO"; productId: string; stockKind?: "raw" | "finished"; gradeId?: string | null; packagingFormatId?: string | null;
  qty: number; lotIds?: string[]; coldRoomId?: string | null; multipleOf?: number;
}): Promise<AllocatePick[]> {
  const kind = o.stockKind ?? "raw";
  const conds = [eq(inventoryBalances.tenantId, ctx.tenantId), eq(inventoryBalances.stockKind, kind), eq(inventoryBalances.productId, o.productId),
    kind === "finished" ? gt(inventoryBalances.units, EPS) : gt(inventoryBalances.qtyKg, EPS)];
  if (o.gradeId) conds.push(eq(inventoryBalances.gradeId, o.gradeId));
  if (o.packagingFormatId) conds.push(eq(inventoryBalances.packagingFormatId, o.packagingFormatId));
  if (o.coldRoomId) conds.push(eq(inventoryBalances.coldRoomId, o.coldRoomId));
  if (o.lotIds?.length) conds.push(or(...o.lotIds.map((l) => eq(inventoryBalances.lotId, l)))!);
  const rows = await tx.select({ b: inventoryBalances, receivedAt: purchaseLots.receivedAt, deadline: purchaseLots.storageDeadline })
    .from(inventoryBalances).innerJoin(purchaseLots, eq(purchaseLots.id, inventoryBalances.lotId))
    .where(and(...conds))
    .orderBy(...(o.strategy === "FEFO"
      ? [sql`${purchaseLots.storageDeadline} asc nulls last`, asc(purchaseLots.receivedAt), asc(inventoryBalances.balanceKey)]
      : [asc(purchaseLots.receivedAt), asc(purchaseLots.createdAt), asc(inventoryBalances.balanceKey)]))
    .for("update", { of: inventoryBalances });
  let remaining = o.qty;
  const picks: AllocatePick[] = [];
  let available = 0;
  for (const { b } of rows) {
    const avail = kind === "finished" ? b.units : b.qtyKg;
    available += avail;
    if (remaining <= EPS) continue;
    let take = Math.min(avail, remaining);
    if (o.multipleOf && o.multipleOf > 0) take = Math.floor((take + EPS) / o.multipleOf) * o.multipleOf;
    if (take <= EPS) continue;
    remaining = r3(remaining - take);
    const kgTake = kind === "finished" ? (b.units > 0 ? r3(b.qtyKg * (take / b.units)) : 0) : take;
    picks.push({
      balanceId: b.id, lotId: b.lotId, kg: kgTake, units: kind === "finished" ? take : 0,
      unitCostKg: b.qtyKg > EPS ? b.valueBase / b.qtyKg : 0,
      dim: { stockKind: kind, productId: b.productId, lotId: b.lotId, gradeId: b.gradeId, coldRoomId: b.coldRoomId, locationId: b.locationId, crateId: b.crateId, packagingFormatId: b.packagingFormatId },
    });
  }
  if (remaining > EPS) throw new BizError(`Insufficient stock: requested ${o.qty}${kind === "finished" ? " units" : " kg"}, available ${r3(available)}`);
  return picks;
}

/** Re-derive every balance from the ledger and compare. Returns discrepancies (empty = consistent). */
export async function verifyIntegrity(tx: Tx, ctx: Ctx) {
  const ledger = await tx.select({
    stockKind: inventoryTransactions.stockKind, productId: inventoryTransactions.productId, lotId: inventoryTransactions.lotId, gradeId: inventoryTransactions.gradeId,
    coldRoomId: inventoryTransactions.coldRoomId, locationId: inventoryTransactions.locationId, crateId: inventoryTransactions.crateId,
    packagingFormatId: inventoryTransactions.packagingFormatId,
    qty: sql<number>`sum(${inventoryTransactions.qtyKg})::float`, units: sql<number>`sum(${inventoryTransactions.units})::float`, value: sql<number>`sum(${inventoryTransactions.valueBase})::float`,
  }).from(inventoryTransactions).where(eq(inventoryTransactions.tenantId, ctx.tenantId))
    .groupBy(inventoryTransactions.stockKind, inventoryTransactions.productId, inventoryTransactions.lotId, inventoryTransactions.gradeId, inventoryTransactions.coldRoomId,
      inventoryTransactions.locationId, inventoryTransactions.crateId, inventoryTransactions.packagingFormatId);
  const expected = new Map(ledger.map((l) => [balanceKey({ ...l, stockKind: l.stockKind as "raw" | "finished" }), l]));
  const balances = await tx.select().from(inventoryBalances).where(eq(inventoryBalances.tenantId, ctx.tenantId));
  const issues: string[] = [];
  for (const b of balances) {
    const e = expected.get(b.balanceKey);
    const q = e?.qty ?? 0, u = e?.units ?? 0, v = e?.value ?? 0;
    if (Math.abs(q - b.qtyKg) > 0.01 || Math.abs(u - b.units) > 0.01 || Math.abs(v - b.valueBase) > 0.05)
      issues.push(`balance ${b.balanceKey}: stored ${b.qtyKg}kg/${b.units}u/${b.valueBase} vs ledger ${q}/${u}/${v}`);
    expected.delete(b.balanceKey);
  }
  for (const [k, e] of expected) if (Math.abs(e.qty) > 0.01) issues.push(`ledger has stock for ${k} (${e.qty} kg) with no balance row`);
  // crate invariant: crate.net_kg == sum of crate balances
  const crateRows = await tx.select().from(crates).where(eq(crates.tenantId, ctx.tenantId));
  const crateBal = new Map<string, number>();
  for (const b of balances) if (b.crateId) crateBal.set(b.crateId, (crateBal.get(b.crateId) ?? 0) + b.qtyKg);
  for (const c of crateRows) if (c.status !== "lost" && Math.abs((crateBal.get(c.id) ?? 0) - c.netKg) > 0.01) issues.push(`crate ${c.code}: net ${c.netKg} vs balance ${crateBal.get(c.id) ?? 0}`);
  return issues;
}
