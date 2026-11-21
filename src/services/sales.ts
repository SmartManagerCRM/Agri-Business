import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Tx } from "@/db";
import { customers, deliveries, deliveryLines, invoices, packagingFormats, payments, products, salesOrderLines, salesOrders } from "@/db/schema";
import { audit, BizError, getTenant, nextSequence, resolveFx, type Ctx } from "./common";
import { allocate, post } from "./inventory";
import { r3, r4 } from "@/lib/money";

export interface OrderInput {
  customerId: string; saleType: "local" | "wholesale" | "export"; status: "quotation" | "confirmed"; orderDate: string; validUntil?: string | null;
  currency: string; fxRate?: number | null; discount?: number; transport?: number; otherCharges?: number; paymentMethod?: string | null; paymentTermsDays?: number | null; notes?: string | null;
  lines: { productId: string; gradeId?: string | null; packagingFormatId?: string | null; quantity: number; unitPrice: number }[];
}

export function orderTotals(lines: { quantity: number; unitPrice: number }[], discount = 0, transport = 0, other = 0) {
  const subtotal = r4(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0));
  return { subtotal, total: r4(subtotal - discount + transport + other) };
}

export async function createOrder(tx: Tx, ctx: Ctx, i: OrderInput) {
  if (!i.lines.length) throw new BizError("Add at least one line");
  if (i.lines.some((l) => l.quantity <= 0 || l.unitPrice < 0)) throw new BizError("Quantities must be positive and prices non-negative");
  const tenant = await getTenant(tx, ctx);
  const [cust] = await tx.select().from(customers).where(and(eq(customers.id, i.customerId), eq(customers.tenantId, ctx.tenantId)));
  if (!cust) throw new BizError("Customer not found");
  for (const l of i.lines) {
    const [p] = await tx.select({ id: products.id }).from(products).where(and(eq(products.id, l.productId), eq(products.tenantId, ctx.tenantId)));
    if (!p) throw new BizError("Product not found");
    if (l.packagingFormatId) { const [f] = await tx.select({ id: packagingFormats.id }).from(packagingFormats).where(and(eq(packagingFormats.id, l.packagingFormatId), eq(packagingFormats.tenantId, ctx.tenantId))); if (!f) throw new BizError("Packaging format not found"); if (!Number.isInteger(l.quantity)) throw new BizError("Packaged quantities must be whole units"); }
  }
  const fx = await resolveFx(tx, ctx, i.currency, tenant.baseCurrency, i.fxRate, i.orderDate);
  const t = orderTotals(i.lines, i.discount ?? 0, i.transport ?? 0, i.otherCharges ?? 0);
  if (t.total < 0) throw new BizError("Total cannot be negative");
  const reference = await nextSequence(tx, ctx, "SO");
  const [o] = await tx.insert(salesOrders).values({
    tenantId: ctx.tenantId, reference, customerId: i.customerId, saleType: i.saleType, status: i.status, orderDate: i.orderDate, validUntil: i.validUntil ?? null, currency: i.currency, fxRate: fx,
    discount: i.discount ?? 0, transport: i.transport ?? 0, otherCharges: i.otherCharges ?? 0, paymentMethod: i.paymentMethod ?? null, paymentTermsDays: i.paymentTermsDays ?? cust.paymentTermsDays,
    subtotal: t.subtotal, total: t.total, totalBase: r4(t.total * fx), notes: i.notes ?? null, createdBy: ctx.userId,
  }).returning();
  await tx.insert(salesOrderLines).values(i.lines.map((l) => ({ tenantId: ctx.tenantId, orderId: o.id, productId: l.productId, gradeId: l.gradeId ?? null, packagingFormatId: l.packagingFormatId ?? null, quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: r4(l.quantity * l.unitPrice) })));
  await audit(tx, ctx, "create", "sales_order", o.id, null, { reference, total: t.total });
  return o;
}

export async function confirmOrder(tx: Tx, ctx: Ctx, orderId: string) {
  const [o] = await tx.select().from(salesOrders).where(and(eq(salesOrders.id, orderId), eq(salesOrders.tenantId, ctx.tenantId))).for("update");
  if (!o) throw new BizError("Order not found");
  if (o.status !== "quotation") throw new BizError("Only quotations can be confirmed");
  await tx.update(salesOrders).set({ status: "confirmed" }).where(eq(salesOrders.id, orderId));
  await audit(tx, ctx, "confirm", "sales_order", orderId);
}

export async function cancelOrder(tx: Tx, ctx: Ctx, orderId: string) {
  const [o] = await tx.select().from(salesOrders).where(and(eq(salesOrders.id, orderId), eq(salesOrders.tenantId, ctx.tenantId))).for("update");
  if (!o) throw new BizError("Order not found");
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(deliveries).where(and(eq(deliveries.orderId, orderId), eq(deliveries.status, "confirmed")));
  if (n > 0) throw new BizError("An order with deliveries cannot be cancelled");
  const [{ m }] = await tx.select({ m: sql<number>`count(*)::int` }).from(invoices).where(and(eq(invoices.orderId, orderId), sql`${invoices.status} <> 'void'`));
  if (m > 0) throw new BizError("Void the invoices first");
  await tx.update(salesOrders).set({ status: "cancelled" }).where(eq(salesOrders.id, orderId));
  await audit(tx, ctx, "cancel", "sales_order", orderId);
}

/** Confirm a stock dispatch: reduces inventory (FIFO/FEFO or chosen lots) and records the delivery note with COGS per lot. */
export async function dispatchDelivery(tx: Tx, ctx: Ctx, i: { orderId: string; deliveryDate: string; transporter?: string; notes?: string; lines: { orderLineId: string; quantity: number; lotIds?: string[] }[] }) {
  const tenant = await getTenant(tx, ctx);
  const [o] = await tx.select().from(salesOrders).where(and(eq(salesOrders.id, i.orderId), eq(salesOrders.tenantId, ctx.tenantId))).for("update");
  if (!o) throw new BizError("Order not found");
  if (!["confirmed", "partially_delivered"].includes(o.status)) throw new BizError(`Order is ${o.status}: confirm the quotation before dispatching`);
  const lines = i.lines.filter((l) => l.quantity > 0);
  if (!lines.length) throw new BizError("Enter a quantity to deliver");
  const reference = await nextSequence(tx, ctx, "DN");
  const [del] = await tx.insert(deliveries).values({ tenantId: ctx.tenantId, reference, orderId: o.id, deliveryDate: i.deliveryDate, transporter: i.transporter ?? null, notes: i.notes ?? null, createdBy: ctx.userId }).returning();
  const group = randomUUID();
  for (const l of lines) {
    const [ol] = await tx.select().from(salesOrderLines).where(and(eq(salesOrderLines.id, l.orderLineId), eq(salesOrderLines.orderId, o.id))).for("update");
    if (!ol) throw new BizError("Order line not found");
    const remaining = r3(ol.quantity - ol.deliveredQty);
    if (l.quantity > remaining + 0.0005) throw new BizError(`Cannot deliver ${l.quantity}: only ${remaining} remaining on this line`);
    const finished = !!ol.packagingFormatId;
    const picks = await allocate(tx, ctx, { strategy: tenant.allocationStrategy, productId: ol.productId, stockKind: finished ? "finished" : "raw", gradeId: ol.gradeId, packagingFormatId: ol.packagingFormatId, qty: l.quantity, lotIds: l.lotIds });
    for (const p of picks) {
      const r = await post(tx, ctx, { txGroup: group, type: "sale_dispatch", dim: p.dim, qtyKg: -p.kg, units: finished ? -p.units : 0, refType: "delivery", refId: del.id, reason: `${reference} / ${o.reference}` });
      await tx.insert(deliveryLines).values({ tenantId: ctx.tenantId, deliveryId: del.id, orderLineId: ol.id, lotId: p.lotId, productId: ol.productId, gradeId: p.dim.gradeId ?? null, packagingFormatId: ol.packagingFormatId, kg: p.kg, units: finished ? p.units : 0, cogsBase: -r.valueBase });
    }
    await tx.update(salesOrderLines).set({ deliveredQty: r3(ol.deliveredQty + l.quantity) }).where(eq(salesOrderLines.id, ol.id));
  }
  const all = await tx.select().from(salesOrderLines).where(eq(salesOrderLines.orderId, o.id));
  const complete = all.every((x) => x.deliveredQty >= x.quantity - 0.0005);
  await tx.update(salesOrders).set({ status: complete ? "delivered" : "partially_delivered" }).where(eq(salesOrders.id, o.id));
  await audit(tx, ctx, "dispatch", "delivery", del.id, null, { reference, order: o.reference });
  return del;
}

export async function createInvoice(tx: Tx, ctx: Ctx, i: { orderId: string; issueDate: string; dueDate?: string | null; amount?: number; notes?: string }) {
  const [o] = await tx.select().from(salesOrders).where(and(eq(salesOrders.id, i.orderId), eq(salesOrders.tenantId, ctx.tenantId))).for("update");
  if (!o) throw new BizError("Order not found");
  if (o.status === "quotation" || o.status === "cancelled") throw new BizError("Confirm the order before invoicing");
  const [{ s }] = await tx.select({ s: sql<number>`coalesce(sum(${invoices.total}),0)::float` }).from(invoices).where(and(eq(invoices.orderId, o.id), sql`${invoices.status} <> 'void'`));
  const left = r4(o.total - s);
  const amount = i.amount ?? left;
  if (amount <= 0) throw new BizError("Nothing left to invoice");
  if (amount > left + 0.01) throw new BizError(`Invoice amount exceeds the un-invoiced balance (${left})`);
  const reference = await nextSequence(tx, ctx, "INV");
  const due = i.dueDate ?? (o.paymentTermsDays ? new Date(new Date(i.issueDate).getTime() + o.paymentTermsDays * 86400000).toISOString().slice(0, 10) : i.issueDate);
  const [inv] = await tx.insert(invoices).values({ tenantId: ctx.tenantId, reference, orderId: o.id, customerId: o.customerId, issueDate: i.issueDate, dueDate: due, currency: o.currency, fxRate: o.fxRate, total: amount, totalBase: r4(amount * o.fxRate), notes: i.notes ?? null }).returning();
  await audit(tx, ctx, "create", "invoice", inv.id, null, { reference, amount });
  return inv;
}

export async function voidInvoice(tx: Tx, ctx: Ctx, invoiceId: string) {
  const [inv] = await tx.select().from(invoices).where(and(eq(invoices.id, invoiceId), eq(invoices.tenantId, ctx.tenantId))).for("update");
  if (!inv) throw new BizError("Invoice not found");
  if (inv.paidBase > 0) throw new BizError("An invoice with payments cannot be voided");
  await tx.update(invoices).set({ status: "void" }).where(eq(invoices.id, invoiceId));
  await audit(tx, ctx, "void", "invoice", invoiceId);
}

export async function receiveCustomerPayment(tx: Tx, ctx: Ctx, i: { invoiceId: string; amount: number; currency: string; fxRate?: number | null; method: string; paidAt: string; notes?: string }) {
  if (i.amount <= 0) throw new BizError("Payment amount must be positive");
  const tenant = await getTenant(tx, ctx);
  const [inv] = await tx.select().from(invoices).where(and(eq(invoices.id, i.invoiceId), eq(invoices.tenantId, ctx.tenantId))).for("update");
  if (!inv) throw new BizError("Invoice not found");
  if (inv.status === "void") throw new BizError("Invoice is void");
  const fx = await resolveFx(tx, ctx, i.currency, tenant.baseCurrency, i.fxRate, i.paidAt);
  const base = r4(i.amount * fx);
  const outstanding = r4(inv.totalBase - inv.paidBase);
  if (base > outstanding + 0.01) throw new BizError(`Payment exceeds outstanding balance (${outstanding} ${tenant.baseCurrency})`);
  const reference = await nextSequence(tx, ctx, "RCT");
  const [pay] = await tx.insert(payments).values({ tenantId: ctx.tenantId, reference, direction: "in", partyType: "customer", partyId: inv.customerId, targetType: "invoice", targetId: inv.id, amount: i.amount, currency: i.currency, fxRate: fx, amountBase: base, method: i.method, paidAt: i.paidAt, notes: i.notes ?? null, createdBy: ctx.userId }).returning();
  const paid = r4(inv.paidBase + base);
  await tx.update(invoices).set({ paidBase: paid, status: paid >= inv.totalBase - 0.01 ? "paid" : "partial" }).where(eq(invoices.id, inv.id));
  await audit(tx, ctx, "payment", "invoice", inv.id, null, { reference, base });
  return pay;
}
