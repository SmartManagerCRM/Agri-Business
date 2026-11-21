import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { newTenant, baseData } from "./helpers";
import { createPurchase, receiveLot, paySupplier, computePurchaseTotals } from "@/services/purchasing";
import { allocate, verifyIntegrity, post } from "@/services/inventory";
import { createCrates, loadCrate, unloadCrate, transferCrate, setCrateStatus } from "@/services/crates";
import { transferStock, writeOff, adjustStock } from "@/services/stock";
import { crates, inventoryBalances, inventoryTransactions, purchaseLots, tenants } from "@/db/schema";

describe("purchasing → reception → ledger", () => {
  let t: Awaited<ReturnType<typeof newTenant>>, d: Awaited<ReturnType<typeof baseData>>;
  beforeAll(async () => { t = await newTenant(); d = await baseData(t); });

  it("computes totals with attributable expenses and creates a unique lot", async () => {
    const r = computePurchaseTotals({ quantityKg: 1000, pricePerKg: 1.2, transportCost: 100, loadingCost: 50, unloadingCost: 50, commission: 30, otherCosts: 20 }, 1);
    expect(r.productAmount).toBe(1200); expect(r.total).toBe(1450);
    const { purchase, lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-10", quantityKg: 1000, pricePerKg: 1.2, currency: "TND", transportCost: 100, loadingCost: 50, unloadingCost: 50, commission: 30, otherCosts: 20 }));
    expect(lot.lotNo).toMatch(/^LOT-\d{4}-000001$/);
    expect(purchase.reference).toMatch(/^PO-\d{4}-000001$/);
    expect(lot.totalCostBase).toBe(1450);
    const { lot: lot2 } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-11", quantityKg: 10, pricePerKg: 1, currency: "TND" }));
    expect(lot2.lotNo).toMatch(/000002$/);
  });

  it("requires an explicit/configured rate for foreign currency (never invents one)", async () => {
    await expect(t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-10", quantityKg: 100, pricePerKg: 1, currency: "EUR" }))).rejects.toThrow(/exchange rate/i);
    const { purchase } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-10", quantityKg: 100, pricePerKg: 1, currency: "EUR", fxRate: 3.3 }));
    expect(purchase.totalAmountBase).toBeCloseTo(330, 3); expect(purchase.currency).toBe("EUR"); expect(purchase.fxRate).toBe(3.3);
  });

  it("partial supplier payments and over-payment protection", async () => {
    const { purchase } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.apples.id, purchaseDate: "2026-01-10", quantityKg: 100, pricePerKg: 2, currency: "TND" }));
    await t.run((tx) => paySupplier(tx, t.ctx, { purchaseId: purchase.id, amount: 50, currency: "TND", method: "cash", paidAt: "2026-01-11" }));
    let p = await t.run(async (tx) => (await tx.query.purchases.findFirst({ where: (x, { eq }) => eq(x.id, purchase.id) }))!);
    expect(p.paymentStatus).toBe("partial"); expect(p.paidBase).toBe(50);
    await expect(t.run((tx) => paySupplier(tx, t.ctx, { purchaseId: purchase.id, amount: 200, currency: "TND", method: "cash", paidAt: "2026-01-11" }))).rejects.toThrow(/exceeds/);
    await t.run((tx) => paySupplier(tx, t.ctx, { purchaseId: purchase.id, amount: 150, currency: "TND", method: "cash", paidAt: "2026-01-12" }));
    p = await t.run(async (tx) => (await tx.query.purchases.findFirst({ where: (x, { eq }) => eq(x.id, purchase.id) }))!);
    expect(p.paymentStatus).toBe("paid");
  });

  it("reception moves accepted qty to inventory at lot cost; rejected stay out", async () => {
    const { lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-02-01", quantityKg: 2000, pricePerKg: 1, currency: "TND", transportCost: 200 }));
    await expect(t.run((tx) => receiveLot(tx, t.ctx, { lotId: lot.id, receivedKg: 2000, acceptedKg: 1500, rejectedKg: 100, damagedKg: 100 }))).rejects.toThrow(/must equal/);
    await t.run((tx) => receiveLot(tx, t.ctx, { lotId: lot.id, receivedKg: 2000, crateCount: 100, acceptedKg: 1800, rejectedKg: 150, damagedKg: 50, gradeId: d.g.A.id }));
    const l = await t.run(async (tx) => (await tx.select().from(purchaseLots).where(eq(purchaseLots.id, lot.id)))[0]);
    expect(l.acceptedKg).toBe(1800); expect(l.status).toBe("received");
    expect(l.costPerKgBase).toBeCloseTo(2200 / 1800, 3);
    expect(l.storageDeadline).toBeTruthy();
    const bal = await t.run((tx) => tx.select().from(inventoryBalances).where(eq(inventoryBalances.lotId, lot.id)));
    expect(bal).toHaveLength(1); expect(bal[0].qtyKg).toBe(1800); expect(bal[0].valueBase).toBeCloseTo(2200, 2);
    await expect(t.run((tx) => receiveLot(tx, t.ctx, { lotId: lot.id, receivedKg: 10, acceptedKg: 10 }))).rejects.toThrow(/already/);
  });
});

describe("crates are assets, stock is inventory", () => {
  let t: Awaited<ReturnType<typeof newTenant>>, d: Awaited<ReturnType<typeof baseData>>, lotId: string, crateIds: string[];
  beforeAll(async () => {
    t = await newTenant(); d = await baseData(t);
    const { lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-02-01", quantityKg: 100, pricePerKg: 1, currency: "TND" }));
    lotId = lot.id;
    await t.run((tx) => receiveLot(tx, t.ctx, { lotId, receivedKg: 100, acceptedKg: 100, gradeId: d.g.A.id }));
    crateIds = (await t.run((tx) => createCrates(tx, t.ctx, { typeId: d.ct.id, count: 3 }))).map((c) => c.id);
  });

  it("generates unique crate codes + QR tokens", async () => {
    const rows = await t.run((tx) => tx.select().from(crates));
    expect(new Set(rows.map((r) => r.code)).size).toBe(3); expect(new Set(rows.map((r) => r.qrToken)).size).toBe(3);
    expect(rows[0].code).toMatch(/^CRATE-\d{6}$/);
  });
  it("blocks exceeding maximum capacity (and leaves stock untouched)", async () => {
    await expect(t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[0], lotId, gradeId: d.g.A.id, kg: 25, toColdRoomId: d.cr1.id }))).rejects.toThrow(/capacity/i);
    const b = await t.run((tx) => tx.select().from(inventoryBalances));
    expect(b.reduce((s, x) => s + x.qtyKg, 0)).toBe(100);
  });
  it("loads, tops up, rejects mixing lots, transfers and unloads while staying consistent", async () => {
    await t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[0], lotId, gradeId: d.g.A.id, kg: 12, toColdRoomId: d.cr1.id }));
    await expect(t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[0], lotId, gradeId: d.g.A.id, kg: 9, toColdRoomId: d.cr1.id }))).rejects.toThrow(/capacity/i);
    await t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[0], lotId, gradeId: d.g.A.id, kg: 8, toColdRoomId: d.cr1.id }));
    let c = (await t.run((tx) => tx.select().from(crates).where(eq(crates.id, crateIds[0]))))[0];
    expect(c.netKg).toBe(20); expect(c.status).toBe("occupied"); expect(c.coldRoomId).toBe(d.cr1.id);
    await t.run((tx) => transferCrate(tx, t.ctx, { crateId: crateIds[0], toColdRoomId: d.cr2.id }));
    c = (await t.run((tx) => tx.select().from(crates).where(eq(crates.id, crateIds[0]))))[0];
    expect(c.coldRoomId).toBe(d.cr2.id);
    await t.run((tx) => unloadCrate(tx, t.ctx, { crateId: crateIds[0], kg: 5 }));
    c = (await t.run((tx) => tx.select().from(crates).where(eq(crates.id, crateIds[0]))))[0];
    expect(c.netKg).toBe(15);
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
    await expect(t.run((tx) => setCrateStatus(tx, t.ctx, { crateId: crateIds[0], status: "damaged" }))).rejects.toThrow(/Unload/);
    await t.run((tx) => unloadCrate(tx, t.ctx, { crateId: crateIds[0] }));
    c = (await t.run((tx) => tx.select().from(crates).where(eq(crates.id, crateIds[0]))))[0];
    expect(c.status).toBe("empty"); expect(c.lotId).toBeNull();
    await t.run((tx) => setCrateStatus(tx, t.ctx, { crateId: crateIds[0], status: "damaged" }));
    await expect(t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[0], lotId, gradeId: d.g.A.id, kg: 1, toColdRoomId: d.cr1.id }))).rejects.toThrow(/damaged/);
  });
  it("lost crate with product writes the product off as a loss", async () => {
    await t.run((tx) => loadCrate(tx, t.ctx, { crateId: crateIds[1], lotId, gradeId: d.g.A.id, kg: 10, toColdRoomId: d.cr1.id }));
    await t.run((tx) => setCrateStatus(tx, t.ctx, { crateId: crateIds[1], status: "lost", note: "missing at audit" }));
    const tx1 = await t.run((tx) => tx.select().from(inventoryTransactions).where(eq(inventoryTransactions.type, "loss")));
    expect(tx1).toHaveLength(1); expect(tx1[0].qtyKg).toBe(-10); expect(tx1[0].valueBase).toBeCloseTo(-10, 2);
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
  });
  it("ledger is immutable", async () => {
    await expect(t.run((tx) => tx.update(inventoryTransactions).set({ qtyKg: 999 }))).rejects.toThrow(/append-only|Failed query/);
    await expect(t.run((tx) => tx.delete(inventoryTransactions))).rejects.toThrow(/append-only|Failed query/);
  });
  it("adjustments, write-offs and transfers require reasons and keep integrity", async () => {
    const bal = (await t.run((tx) => tx.select().from(inventoryBalances))).find((b) => !b.crateId && b.qtyKg > 50)!;
    await expect(t.run((tx) => adjustStock(tx, t.ctx, { balanceId: bal.id, newQtyKg: 70, reason: "" }))).rejects.toThrow(/reason/);
    await t.run((tx) => adjustStock(tx, t.ctx, { balanceId: bal.id, newQtyKg: bal.qtyKg - 2, reason: "Count correction" }));
    await t.run((tx) => writeOff(tx, t.ctx, { balanceId: bal.id, kg: 3, type: "loss", reason: "Rot" }));
    await t.run((tx) => transferStock(tx, t.ctx, { balanceId: bal.id, kg: 20, toColdRoomId: d.cr2.id }));
    await expect(t.run((tx) => writeOff(tx, t.ctx, { balanceId: bal.id, kg: 99999, type: "loss", reason: "x" }))).rejects.toThrow(/Insufficient/);
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
  });
  it("FIFO vs FEFO allocation", async () => {
    const t2 = await newTenant(); const d2 = await baseData(t2);
    const mk = async (date: string, ageDays: number, deadlineDays: number) => {
      const { lot } = await t2.run((tx) => createPurchase(tx, t2.ctx, { supplierId: d2.supplier.id, productId: d2.apples.id, purchaseDate: date, quantityKg: 100, pricePerKg: 1, currency: "TND" }));
      await t2.run((tx) => receiveLot(tx, t2.ctx, { lotId: lot.id, receivedKg: 100, acceptedKg: 100, gradeId: d2.g.A.id }));
      await t2.run((tx) => tx.update(purchaseLots).set({ receivedAt: new Date(Date.now() - ageDays * 86400000), storageDeadline: new Date(Date.now() + deadlineDays * 86400000).toISOString().slice(0, 10) }).where(eq(purchaseLots.id, lot.id)));
      return lot.id;
    };
    const oldLongDeadline = await mk("2026-01-01", 30, 90);
    const newShortDeadline = await mk("2026-02-01", 5, 10);
    const fifo = await t2.run((tx) => allocate(tx, t2.ctx, { strategy: "FIFO", productId: d2.apples.id, qty: 50 }));
    const fefo = await t2.run((tx) => allocate(tx, t2.ctx, { strategy: "FEFO", productId: d2.apples.id, qty: 50 }));
    expect(fifo[0].lotId).toBe(oldLongDeadline); expect(fefo[0].lotId).toBe(newShortDeadline);
    const both = await t2.run((tx) => allocate(tx, t2.ctx, { strategy: "FIFO", productId: d2.apples.id, qty: 150 }));
    expect(both.map((p) => p.kg)).toEqual([100, 50]);
    await expect(t2.run((tx) => allocate(tx, t2.ctx, { strategy: "FIFO", productId: d2.apples.id, qty: 500 }))).rejects.toThrow(/Insufficient/);
  });
  it("concurrent withdrawals never oversell", async () => {
    const t3 = await newTenant(); const d3 = await baseData(t3);
    const { lot } = await t3.run((tx) => createPurchase(tx, t3.ctx, { supplierId: d3.supplier.id, productId: d3.apples.id, purchaseDate: "2026-01-01", quantityKg: 100, pricePerKg: 1, currency: "TND" }));
    await t3.run((tx) => receiveLot(tx, t3.ctx, { lotId: lot.id, receivedKg: 100, acceptedKg: 100 }));
    const bal = (await t3.run((tx) => tx.select().from(inventoryBalances)))[0];
    const results = await Promise.allSettled(Array.from({ length: 5 }, () => t3.run((tx) => post(tx, t3.ctx, { txGroup: crypto.randomUUID(), type: "withdrawal", dim: { productId: bal.productId, lotId: bal.lotId, gradeId: bal.gradeId }, qtyKg: -30, reason: "race" }))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    const after = (await t3.run((tx) => tx.select().from(inventoryBalances)))[0];
    expect(after.qtyKg).toBe(10);
    expect(await t3.run((tx) => verifyIntegrity(tx, t3.ctx))).toEqual([]);
  });
});
void tenants;
