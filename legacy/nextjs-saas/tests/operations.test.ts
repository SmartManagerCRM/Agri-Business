import { describe, it, expect, beforeAll } from "vitest";
import { eq } from "drizzle-orm";
import { newTenant, baseData } from "./helpers";
import { createPurchase, receiveLot } from "@/services/purchasing";
import { verifyIntegrity } from "@/services/inventory";
import { createProcessing } from "@/services/processing";
import { createPackaging } from "@/services/packaging";
import { createOrder, confirmOrder, dispatchDelivery, createInvoice, receiveCustomerPayment, cancelOrder } from "@/services/sales";
import { setExchangeRate, createExpense } from "@/services/finance";
import { inventoryBalances, packagingMaterials, processingLines } from "@/db/schema";

describe("processing → packaging → sales (full lifecycle)", () => {
  let t: Awaited<ReturnType<typeof newTenant>>, d: Awaited<ReturnType<typeof baseData>>;
  let lotA: string, lotB: string;
  beforeAll(async () => {
    t = await newTenant(); d = await baseData(t);
    const mk = async (kg: number, price: number, exp: number) => {
      const { lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.oranges.id, purchaseDate: "2026-01-05", quantityKg: kg, pricePerKg: price, currency: "TND", transportCost: exp }));
      await t.run((tx) => receiveLot(tx, t.ctx, { lotId: lot.id, receivedKg: kg, acceptedKg: kg }));
      return lot.id;
    };
    lotA = await mk(1000, 1.0, 0);    // cost 1.000/kg
    await new Promise((r) => setTimeout(r, 10));
    lotB = await mk(1000, 1.2, 200);  // cost 1.400/kg
  });

  it("sorting 2 lots preserves lot traceability and carries cost into outputs", async () => {
    const op = await t.run((tx) => createProcessing(tx, t.ctx, {
      productId: d.oranges.id, processedAt: "2026-01-20", expenseAmount: 200, auto: { kg: 2000 }, lossKg: 100,
      outputs: [{ gradeId: d.g.A.id, kg: 1000 }, { gradeId: d.g.B.id, kg: 650 }, { gradeId: d.g.C.id, kg: 250 }],
    }));
    expect(op.outputKg).toBe(1900); expect(op.lossKg).toBe(100);
    const bal = await t.run((tx) => tx.select().from(inventoryBalances));
    const sum = (f: (b: typeof bal[number]) => boolean) => bal.filter(f).reduce((s, b) => s + b.qtyKg, 0);
    expect(sum((b) => b.gradeId === d.g.A.id)).toBeCloseTo(1000, 2);
    expect(sum((b) => b.lotId === lotA)).toBeCloseTo(950, 2); // half of 1900
    expect(sum((b) => b.lotId === lotB)).toBeCloseTo(950, 2);
    // total value conserved: 1000 + 1400 + 200 processing
    expect(bal.reduce((s, b) => s + b.valueBase, 0)).toBeCloseTo(2600, 1);
    // lot A (cost 1000 + 100 share of expense) over 950 good kg
    const lotAVal = bal.filter((b) => b.lotId === lotA).reduce((s, b) => s + b.valueBase, 0);
    expect(lotAVal).toBeCloseTo(1100, 1);
    const lines = await t.run((tx) => tx.select().from(processingLines).where(eq(processingLines.operationId, op.id)));
    expect(lines.filter((l) => l.direction === "loss").reduce((s, l) => s + l.kg, 0)).toBeCloseTo(100, 2);
    await expect(t.run((tx) => createProcessing(tx, t.ctx, { productId: d.oranges.id, processedAt: "2026-01-20", auto: { kg: 10 }, outputs: [{ gradeId: d.g.A.id, kg: 5 }] }))).rejects.toThrow(/must equal/);
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
  });

  it("packaging creates finished goods with cost per kg / per carton and consumes materials", async () => {
    const [mat] = await t.run((tx) => tx.insert(packagingMaterials).values({ tenantId: t.ctx.tenantId, name: "5kg carton", stockQty: 500, unitCost: 0.3 }).returning());
    const before = (await t.run((tx) => tx.select().from(inventoryBalances))).filter((b) => b.gradeId === d.g.A.id).reduce((s, b) => s + b.valueBase, 0);
    const op = await t.run((tx) => createPackaging(tx, t.ctx, { productId: d.oranges.id, gradeId: d.g.A.id, formatId: d.f5.id, units: 200, packagedAt: "2026-01-22", materialId: mat.id, laborCost: 100, processingCost: 20 }));
    expect(op.inputKg).toBe(1000);
    expect(op.materialCostBase).toBeCloseTo(60, 2);
    expect(op.totalCostBase).toBeCloseTo(before + 60 + 100 + 20, 1);
    expect(op.costPerUnitBase).toBeCloseTo(op.totalCostBase / 200, 3);
    expect(op.costPerKgBase).toBeCloseTo(op.totalCostBase / 1000, 3);
    const fin = (await t.run((tx) => tx.select().from(inventoryBalances))).filter((b) => b.stockKind === "finished");
    expect(fin.reduce((s, b) => s + b.units, 0)).toBe(200);
    expect(fin.reduce((s, b) => s + b.valueBase, 0)).toBeCloseTo(op.totalCostBase, 1);
    const [m2] = await t.run((tx) => tx.select().from(packagingMaterials).where(eq(packagingMaterials.id, mat.id)));
    expect(m2.stockQty).toBe(300);
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
  });

  it("sales: stock only drops on confirmed dispatch; partial deliveries & payments; COGS per lot", async () => {
    const order = await t.run((tx) => createOrder(tx, t.ctx, { customerId: d.customer.id, saleType: "wholesale", status: "quotation", orderDate: "2026-02-01", currency: "TND", discount: 10, transport: 20,
      lines: [{ productId: d.oranges.id, gradeId: d.g.A.id, packagingFormatId: d.f5.id, quantity: 100, unitPrice: 12 }, { productId: d.oranges.id, gradeId: d.g.B.id, quantity: 300, unitPrice: 1.8 }] }));
    expect(order.total).toBeCloseTo(100 * 12 + 300 * 1.8 - 10 + 20, 3);
    const stockBefore = (await t.run((tx) => tx.select().from(inventoryBalances))).reduce((s, b) => s + b.qtyKg, 0);
    await expect(t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-02", lines: [] }))).rejects.toThrow(/confirm|quantity|Enter/i);
    await t.run((tx) => confirmOrder(tx, t.ctx, order.id));
    expect((await t.run((tx) => tx.select().from(inventoryBalances))).reduce((s, b) => s + b.qtyKg, 0)).toBe(stockBefore); // confirming does not touch stock
    const lines = await t.run((tx) => tx.query.salesOrderLines.findMany({ where: (x, { eq }) => eq(x.orderId, order.id) }));
    const pk = lines.find((l) => l.packagingFormatId)!, loose = lines.find((l) => !l.packagingFormatId)!;
    await expect(t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-02", lines: [{ orderLineId: pk.id, quantity: 150 }] }))).rejects.toThrow(/remaining/);
    const del = await t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-02", lines: [{ orderLineId: pk.id, quantity: 60 }, { orderLineId: loose.id, quantity: 300 }] }));
    expect(del.reference).toMatch(/^DN-/);
    let o = await t.run(async (tx) => (await tx.query.salesOrders.findFirst({ where: (x, { eq }) => eq(x.id, order.id) }))!);
    expect(o.status).toBe("partially_delivered");
    const dl = await t.run((tx) => tx.query.deliveryLines.findMany({ where: (x, { eq }) => eq(x.deliveryId, del.id) }));
    expect(dl.every((x) => x.cogsBase > 0 && x.lotId)).toBe(true);
    const stockAfter = (await t.run((tx) => tx.select().from(inventoryBalances))).reduce((s, b) => s + b.qtyKg, 0);
    expect(stockBefore - stockAfter).toBeCloseTo(60 * 5 + 300, 2);
    await t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-05", lines: [{ orderLineId: pk.id, quantity: 40 }] }));
    o = await t.run(async (tx) => (await tx.query.salesOrders.findFirst({ where: (x, { eq }) => eq(x.id, order.id) }))!);
    expect(o.status).toBe("delivered");
    await expect(t.run((tx) => cancelOrder(tx, t.ctx, order.id))).rejects.toThrow(/deliveries/);
    // invoice + partial payments
    const inv = await t.run((tx) => createInvoice(tx, t.ctx, { orderId: order.id, issueDate: "2026-02-05" }));
    expect(inv.total).toBe(order.total);
    await t.run((tx) => receiveCustomerPayment(tx, t.ctx, { invoiceId: inv.id, amount: 1000, currency: "TND", method: "bank", paidAt: "2026-02-10" }));
    let i2 = await t.run(async (tx) => (await tx.query.invoices.findFirst({ where: (x, { eq }) => eq(x.id, inv.id) }))!);
    expect(i2.status).toBe("partial");
    await expect(t.run((tx) => receiveCustomerPayment(tx, t.ctx, { invoiceId: inv.id, amount: 99999, currency: "TND", method: "bank", paidAt: "2026-02-10" }))).rejects.toThrow(/exceeds/);
    await t.run((tx) => receiveCustomerPayment(tx, t.ctx, { invoiceId: inv.id, amount: inv.total - 1000, currency: "TND", method: "cash", paidAt: "2026-02-11" }));
    i2 = await t.run(async (tx) => (await tx.query.invoices.findFirst({ where: (x, { eq }) => eq(x.id, inv.id) }))!);
    expect(i2.status).toBe("paid");
    expect(await t.run((tx) => verifyIntegrity(tx, t.ctx))).toEqual([]);
  });

  it("insufficient stock blocks the whole dispatch atomically", async () => {
    const order = await t.run((tx) => createOrder(tx, t.ctx, { customerId: d.customer.id, saleType: "local", status: "confirmed", orderDate: "2026-02-01", currency: "TND", lines: [{ productId: d.oranges.id, gradeId: d.g.C.id, quantity: 5000, unitPrice: 1 }] }));
    const [l] = await t.run((tx) => tx.query.salesOrderLines.findMany({ where: (x, { eq }) => eq(x.orderId, order.id) }));
    const before = await t.run((tx) => tx.select().from(inventoryBalances));
    await expect(t.run((tx) => dispatchDelivery(tx, t.ctx, { orderId: order.id, deliveryDate: "2026-02-02", lines: [{ orderLineId: l.id, quantity: 5000 }] }))).rejects.toThrow(/Insufficient/);
    const after = await t.run((tx) => tx.select().from(inventoryBalances));
    expect(after.map((b) => b.qtyKg).sort()).toEqual(before.map((b) => b.qtyKg).sort());
    const dels = await t.run((tx) => tx.query.deliveries.findMany({ where: (x, { eq }) => eq(x.orderId, order.id) }));
    expect(dels).toHaveLength(0);
  });

  it("multi-currency keeps original currency + rate", async () => {
    await t.run((tx) => setExchangeRate(tx, t.ctx, { currency: "EUR", rateToBase: 3.4, effectiveDate: "2026-01-01" }));
    const e = await t.run((tx) => createExpense(tx, t.ctx, { category: "electricity", description: "Power", amount: 100, currency: "EUR", expenseDate: "2026-02-01" }));
    expect(e.currency).toBe("EUR"); expect(e.fxRate).toBe(3.4); expect(e.amountBase).toBeCloseTo(340, 3);
  });
});
