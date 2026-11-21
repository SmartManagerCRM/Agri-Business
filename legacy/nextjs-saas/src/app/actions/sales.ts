"use server";
import { z } from "zod";
import { defineAction, zDate, zId, zNum, zOptDate, zOptNum, zOptStr } from "@/lib/action";
import { BizError } from "@/services/common";
import { cancelOrder, confirmOrder, createInvoice, createOrder, dispatchDelivery, receiveCustomerPayment, voidInvoice } from "@/services/sales";

const line = z.object({ productId: z.string().uuid(), gradeId: z.string().uuid().nullish().transform((v) => v || null), packagingFormatId: z.string().uuid().nullish().transform((v) => v || null), quantity: z.number().positive(), unitPrice: z.number().min(0) });

export const createOrderAction = defineAction(
  z.object({ customerId: zId, saleType: z.enum(["local", "wholesale", "export"]), status: z.enum(["quotation", "confirmed"]), orderDate: zDate, validUntil: zOptDate, currency: z.string().length(3), fxRate: zOptNum, discount: zOptNum, transport: zOptNum, otherCharges: zOptNum, paymentMethod: zOptStr, paymentTermsDays: zOptNum, notes: zOptStr, lines: z.string().min(2, "Add at least one line") }),
  { perm: "sales.manage", revalidate: ["/app/sales"] },
  async (i, tx, ctx) => {
    let parsed: unknown; try { parsed = JSON.parse(i.lines); } catch { throw new BizError("Invalid lines"); }
    const lines = z.array(line).min(1, "Add at least one line").safeParse(parsed);
    if (!lines.success) throw new BizError("Every line needs a product, a positive quantity and a price");
    const o = await createOrder(tx, ctx, { ...i, lines: lines.data });
    return `/app/sales/${o.id}`;
  },
);
export const confirmOrderAction = defineAction(z.object({ orderId: zId }), { perm: "sales.manage" }, async (i, tx, ctx) => { await confirmOrder(tx, ctx, i.orderId); return { message: "Order confirmed" }; });
export const cancelOrderAction = defineAction(z.object({ orderId: zId }), { perm: "sales.manage" }, async (i, tx, ctx) => { await cancelOrder(tx, ctx, i.orderId); return "/app/sales"; });

export const dispatchAction = defineAction(
  z.object({ orderId: zId, deliveryDate: zDate, transporter: zOptStr, notes: zOptStr }),
  { perm: "sales.dispatch", revalidate: ["/app/sales", "/app/inventory"] },
  async (i, tx, ctx, _s, fd) => {
    const lines: { orderLineId: string; quantity: number }[] = [];
    for (const [k, v] of fd.entries()) if (k.startsWith("qty_") && typeof v === "string" && v.trim() !== "") { const q = Number(v); if (!(q >= 0)) throw new BizError("Invalid quantity"); if (q > 0) lines.push({ orderLineId: k.slice(4), quantity: q }); }
    await dispatchDelivery(tx, ctx, { orderId: i.orderId, deliveryDate: i.deliveryDate, transporter: i.transporter, notes: i.notes, lines });
    return { message: "Dispatch confirmed — inventory updated" };
  },
);
export const invoiceAction = defineAction(z.object({ orderId: zId, issueDate: zDate, dueDate: zOptDate, amount: zOptNum }), { perm: "sales.manage" }, async (i, tx, ctx) => { await createInvoice(tx, ctx, i); return { message: "Invoice created" }; });
export const voidInvoiceAction = defineAction(z.object({ invoiceId: zId }), { perm: "sales.manage" }, async (i, tx, ctx) => { await voidInvoice(tx, ctx, i.invoiceId); return { message: "Invoice voided" }; });
export const customerPaymentAction = defineAction(z.object({ invoiceId: zId, amount: zNum.positive(), currency: z.string().length(3), fxRate: zOptNum, method: z.string().min(1), paidAt: zDate, notes: zOptStr }), { perm: "finance.payments", revalidate: ["/app/sales", "/app/finance"] }, async (i, tx, ctx) => { await receiveCustomerPayment(tx, ctx, i); return { message: "Payment recorded" }; });
