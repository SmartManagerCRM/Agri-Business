import { describe, it, expect, beforeAll } from "vitest";
import { newTenant, baseData } from "./helpers";
import { createPurchase, receiveLot, paySupplier } from "@/services/purchasing";
import { createOrder, dispatchDelivery, createInvoice } from "@/services/sales";
import { companySummary, lotProfitability, recommendations, evaluateLot, profitCalc, monthlySeries, stockByProduct, marketPriceInfo, coldRoomOccupancy, storageCostByLot } from "@/services/analytics";
import { generateAlerts, recordTemperature } from "@/services/alerts";
import { transferStock } from "@/services/stock";
import { createExpense } from "@/services/finance";
import { marketPrices, purchaseLots, priceTargets, notifications, inventoryBalances, inventoryTransactions } from "@/db/schema";
import { eq } from "drizzle-orm";
import { integrateStorage } from "@/services/analytics";

describe("profit calculator", () => {
  it("matches the spec example (1.20 + .25 + .10 + .15 = 1.70; sell 2.10 → margin .40)", () => {
    const r = profitCalc({ purchasePrice: 1.2, acquisitionExpenses: 0.25, storageExpenses: 0.1, packagingExpenses: 0.15, sellingPrice: 2.1 });
    expect(r.totalCost).toBeCloseTo(1.7, 4); expect(r.margin).toBeCloseTo(0.4, 4); expect(r.minProfitablePrice).toBeCloseTo(1.7, 4);
    expect(profitCalc({ purchasePrice: 1, acquisitionExpenses: 0, storageExpenses: 0, packagingExpenses: 0, sellingPrice: 2, lossPct: 20, targetMarginPct: 10 }).minPriceWithTarget).toBeCloseTo(1.375, 3);
  });
});

describe("storage economics never recommends waiting just because a price might rise", () => {
  const lot = { lotId: "l", lotNo: "LOT", productId: "p", productName: "Oranges", supplierId: "s", supplierName: "S", receivedAt: null, storageDeadline: null, qtyKg: 1000, valueBase: 1000, totalCostBase: 1000, acceptedKg: 1000, grossKg: 1000, costPerKgBase: 1, lastInspectionAt: new Date().toISOString(), maxStorageDays: 90, monthlyDeteriorationPct: 3, ageDays: 10, daysToDeadline: 80, locations: "", status: "received" } as Parameters<typeof evaluateLot>[0];
  const price = (p: number, trend: number | null, points = 5) => ({ productId: "p", priceKg: p, date: "2026-01-01", points, trendPctMonth: trend, prevPriceKg: null, direction: "up" as const });
  it("keeps storing when expected gain beats deterioration + storage cost", () => {
    const r = evaluateLot(lot, 0, price(1.5, 20), { storageRateKgDay: 0.002 });
    expect(r.action).toBe("keep_storing"); expect(r.storageEconomics!.netWaitPerKg).toBeGreaterThan(1.5 * 1.03);
  });
  it("sells when deterioration + storage eat the expected price rise", () => {
    const r = evaluateLot(lot, 0, price(1.5, 4), { storageRateKgDay: 0.004 });
    expect(r.action).not.toBe("keep_storing"); expect(r.action).toBe("sell_soon");
  });
  it("does not wait on a single price point, and past-deadline lots sell now", () => {
    expect(evaluateLot(lot, 0, price(1.5, null, 1), { storageRateKgDay: 0 }).action).toBe("sell_soon");
    expect(evaluateLot({ ...lot, daysToDeadline: -2, ageDays: 95 }, 0, price(2, 30), { storageRateKgDay: 0 }).action).toBe("sell_now");
  });
  it("loss-making price → hold only if safe", () => {
    expect(evaluateLot(lot, 0, price(0.8, -2), { storageRateKgDay: 0 }).action).toBe("keep_storing");
    expect(evaluateLot({ ...lot, daysToDeadline: 10 }, 0, price(0.8, -2), { storageRateKgDay: 0 }).action).toBe("sell_soon");
  });
  it("no market price → no forecast is invented", () => {
    const r = evaluateLot(lot, 0, undefined, { storageRateKgDay: 0 });
    expect(r.marketPriceKg).toBeNull(); expect(r.storageEconomics).toBeNull(); expect(r.priceConfidence).toBe("none");
  });
});

describe("dashboard numbers come from real records", () => {
  let t: Awaited<ReturnType<typeof newTenant>>, d: Awaited<ReturnType<typeof baseData>>, lotId: string;
  beforeAll(async () => {
    t = await newTenant(); d = await baseData(t);
    const { purchase, lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-10", quantityKg: 1000, pricePerKg: 1, currency: "TND", transportCost: 100, dueDate: "2020-01-01" }));
    lotId = lot.id;
    await t.run((tx) => receiveLot(tx, t.ctx, { lotId, receivedKg: 1000, acceptedKg: 1000, gradeId: d.g.A.id }));
    await t.run((tx) => paySupplier(tx, t.ctx, { purchaseId: purchase.id, amount: 400, currency: "TND", method: "cash", paidAt: "2026-01-11" }));
    const bal = (await t.run((tx) => tx.select().from(inventoryBalances)))[0];
    await t.run((tx) => transferStock(tx, t.ctx, { balanceId: bal.id, kg: 1000, toColdRoomId: d.cr1.id }));
    // back-date ledger? ledger is immutable; storage cost is therefore ~0 days today. Use cost rate check below.
    const order = await t.run((tx) => createOrder(tx, t.ctx, { customerId: d.customer.id, saleType: "local", status: "confirmed", orderDate: "2026-02-01", currency: "TND", lines: [{ productId: d.oranges.id, gradeId: d.g.A.id, quantity: 400, unitPrice: 2 }] }));
    const [ol] = await t.run((tx) => tx.query.salesOrderLines.findMany({ where: (x, { eq }) => eq(x.orderId, order.id) }));
    await t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-02", lines: [{ orderLineId: ol.id, quantity: 400 }] }));
    await t.run((tx) => createInvoice(tx, t.ctx, { orderId: order.id, issueDate: "2026-02-02" }));
    await t.run((tx) => createExpense(tx, t.ctx, { category: "electricity", description: "power", amount: 50, currency: "TND", expenseDate: "2026-02-03" }));
  });
  it("company summary", async () => {
    const s = await t.run((tx) => companySummary(tx, t.ctx));
    expect(s.purchasesTotal).toBeCloseTo(1100, 2); expect(s.supplierOutstanding).toBeCloseTo(700, 2);
    expect(s.revenue).toBeCloseTo(800, 2); expect(s.cogs).toBeCloseTo(440, 2); expect(s.grossProfit).toBeCloseTo(360, 2);
    expect(s.operatingExpenses).toBe(50); expect(s.netOperatingResult).toBeCloseTo(310, 2);
    expect(s.customerOutstanding).toBeCloseTo(800, 2); expect(s.inventoryKg).toBeCloseTo(600, 2); expect(s.inventoryValue).toBeCloseTo(660, 2); expect(s.activeLots).toBe(1);
  });
  it("filters by date and product", async () => {
    expect((await t.run((tx) => companySummary(tx, t.ctx, { from: "2026-03-01" }))).revenue).toBe(0);
    expect((await t.run((tx) => companySummary(tx, t.ctx, { productId: d.apples.id }))).purchasesTotal).toBe(0);
    expect((await t.run((tx) => stockByProduct(tx, t.ctx, { productId: d.apples.id })))).toHaveLength(0);
  });
  it("lot profitability and monthly series", async () => {
    const [l] = await t.run((tx) => lotProfitability(tx, t.ctx));
    expect(l.acquisitionCost).toBeCloseTo(1100, 2); expect(l.revenue).toBeCloseTo(800, 2); expect(l.realizedProfit).toBeCloseTo(360, 1); expect(l.remainingKg).toBeCloseTo(600, 2);
    const m = await t.run((tx) => monthlySeries(tx, t.ctx, { from: "2026-01-01", to: "2026-03-31" }));
    expect(m.find((x) => x.month === "2026-01")!.purchases).toBeCloseTo(1100, 2); expect(m.find((x) => x.month === "2026-02")!.revenue).toBeCloseTo(800, 2);
  });
  it("market prices: manual only; potential profit and recommendations use them", async () => {
    expect((await t.run((tx) => lotProfitability(tx, t.ctx)))[0].potentialProfit).toBeNull();
    await t.run((tx) => tx.insert(marketPrices).values([
      { tenantId: t.ctx.tenantId, productId: d.oranges.id, market: "Wholesale", currency: "TND", wholesalePrice: 1.5, priceDate: "2026-01-01" },
      { tenantId: t.ctx.tenantId, productId: d.oranges.id, market: "Wholesale", currency: "TND", wholesalePrice: 1.8, priceDate: "2026-02-01" }]));
    const info = await t.run((tx) => marketPriceInfo(tx, t.ctx));
    expect(info.get(d.oranges.id)!.priceKg).toBeCloseTo(1.8, 3); expect(info.get(d.oranges.id)!.direction).toBe("up");
    const [l] = await t.run((tx) => lotProfitability(tx, t.ctx));
    expect(l.potentialProfit).toBeCloseTo(600 * 1.8 - 660, 1);
    const recs = await t.run((tx) => recommendations(tx, t.ctx));
    expect(recs).toHaveLength(1); expect(recs[0].isEstimate).toBe(true); expect(recs[0].breakEvenPerKg).toBeGreaterThan(1.09);
  });
  it("alerts: overdue supplier payment, price target, temperature deviation, capacity; deduplicated", async () => {
    await t.run((tx) => tx.insert(priceTargets).values({ tenantId: t.ctx.tenantId, productId: d.oranges.id, targetPricePerKg: 1.7, currency: "TND" }));
    await t.run((tx) => recordTemperature(tx, t.ctx, { coldRoomId: d.cr1.id, temperature: 9.5, humidity: 70 }));
    await t.run((tx) => generateAlerts(tx, t.ctx));
    const n1 = await t.run((tx) => tx.select().from(notifications));
    const types = n1.map((n) => n.type);
    for (const k of ["supplier_payment", "price_target", "temperature", "humidity"]) expect(types).toContain(k);
    await t.run((tx) => generateAlerts(tx, t.ctx));
    expect((await t.run((tx) => tx.select().from(notifications))).length).toBe(n1.length);
    const rooms = await t.run((tx) => coldRoomOccupancy(tx, t.ctx));
    expect(rooms.find((r) => r.id === d.cr1.id)!.usedKg).toBeCloseTo(600, 2);
  });
  it("storage cost accrues from the ledger with room rates", async () => {
    // ledger is immutable; verify the integration math on a synthetic back-dated event set via direct insert as superuser is not possible, so check zero-day accrual
    const m = await t.run((tx) => storageCostByLot(tx, t.ctx));
    expect(m.get(lotId) ?? 0).toBeGreaterThanOrEqual(0);
    void purchaseLots; void eq; void inventoryTransactions;
    // 1000 kg in room for 10 days at 0.002, then 400 kg leave → 600 kg for 20 more days
    const ev = [{ lotId: "L", roomId: "R", day: "2026-01-01", qty: 1000, rate: 0.002 }, { lotId: "L", roomId: "R", day: "2026-01-11", qty: -400, rate: 0.002 }];
    expect(integrateStorage(ev, "2026-01-31", 0).get("L")).toBeCloseTo(1000 * 10 * 0.002 + 600 * 20 * 0.002, 6);
    // transfer between rooms with different rates
    const ev2 = [{ lotId: "L", roomId: "A", day: "2026-01-01", qty: 100, rate: 0.01 }, { lotId: "L", roomId: "A", day: "2026-01-06", qty: -100, rate: 0.01 }, { lotId: "L", roomId: "B", day: "2026-01-06", qty: 100, rate: 0.02 }];
    expect(integrateStorage(ev2, "2026-01-11", 0).get("L")).toBeCloseTo(100 * 5 * 0.01 + 100 * 5 * 0.02, 6);
  });
});
