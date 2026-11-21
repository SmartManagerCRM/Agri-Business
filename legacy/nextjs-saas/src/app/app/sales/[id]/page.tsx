import { notFound } from "next/navigation";
import Link from "next/link";
import { and, asc, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, KV } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { Attachments } from "@/components/Attachments";
import { customers, deliveries, deliveryLines, grades, invoices, packagingFormats, payments, products, purchaseLots, salesOrderLines, salesOrders } from "@/db/schema";
import { cancelOrderAction, confirmOrderAction, customerPaymentAction, dispatchAction, invoiceAction, voidInvoiceAction } from "@/app/actions/sales";
import { loadOptions } from "@/lib/entities";
import { fmtDate, fmtKg, fmtMoney, today } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function SaleDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("sales"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ o: salesOrders, customer: customers }).from(salesOrders).innerJoin(customers, eq(customers.id, salesOrders.customerId)).where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, ctx.tenantId)));
    if (!r) return null;
    const lines = await tx.select({ l: salesOrderLines, product: products.name, grade: grades.name, fmt: packagingFormats.name }).from(salesOrderLines).innerJoin(products, eq(products.id, salesOrderLines.productId)).leftJoin(grades, eq(grades.id, salesOrderLines.gradeId)).leftJoin(packagingFormats, eq(packagingFormats.id, salesOrderLines.packagingFormatId)).where(eq(salesOrderLines.orderId, id));
    const dels = await tx.select().from(deliveries).where(eq(deliveries.orderId, id)).orderBy(desc(deliveries.deliveryDate));
    const dl = await tx.select({ x: deliveryLines, lot: purchaseLots.lotNo }).from(deliveryLines).innerJoin(purchaseLots, eq(purchaseLots.id, deliveryLines.lotId)).innerJoin(deliveries, eq(deliveries.id, deliveryLines.deliveryId)).where(eq(deliveries.orderId, id));
    const invs = await tx.select().from(invoices).where(eq(invoices.orderId, id)).orderBy(asc(invoices.issueDate));
    const pays = invs.length ? await tx.select().from(payments).where(eq(payments.targetType, "invoice")).orderBy(desc(payments.paidAt)) : [];
    return { ...r, lines, dels, dl, invs, pays: pays.filter((p) => invs.some((i) => i.id === p.targetId)), currencies: await loadOptions(tx, ctx, "currencies") };
  });
  if (!d) notFound();
  const { o } = d; const w = can(s, "sales.manage");
  const invoiced = d.invs.filter((i) => i.status !== "void").reduce((a, i) => a + i.total, 0);
  const canDeliver = ["confirmed", "partially_delivered"].includes(o.status) && can(s, "sales.dispatch");
  return (
    <>
      <PageHeader title={o.reference} subtitle={`${d.customer.name} · ${t(o.saleType)}`} back={{ href: "/app/sales", label: "Sales" }} actions={<>
        <StatusBadge value={o.status} />
        <Link className="btn-ghost" href={`/app/sales/${id}/doc/${o.status === "quotation" ? "quotation" : "order"}`}>🖨 {o.status === "quotation" ? t("Quotation") : t("Sales order")}</Link>
        {o.status === "quotation" && w && <ActionForm action={confirmOrderAction} submit="Confirm as order" compact><input type="hidden" name="orderId" value={id} /></ActionForm>}
        {!["cancelled"].includes(o.status) && w && d.dels.length === 0 && d.invs.filter((i) => i.status !== "void").length === 0 && <ActionForm action={cancelOrderAction} submit="Cancel" compact danger confirm="Cancel this order?"><input type="hidden" name="orderId" value={id} /></ActionForm>}</>} />
      <Grid cols={4} className="mb-4"><Stat label={t("Order total")} value={fmtMoney(o.total, o.currency)} hint={o.currency !== base ? `${fmtMoney(o.totalBase, base)} @ ${o.fxRate}` : undefined} /><Stat label={t("Invoiced")} value={fmtMoney(invoiced, o.currency)} /><Stat label={t("Paid")} value={fmtMoney(d.invs.filter((i) => i.status !== "void").reduce((a, i) => a + i.paidBase / o.fxRate, 0), o.currency)} tone="good" /><Stat label={t("Customer")} value={d.customer.name} hint={d.customer.phone ?? undefined} href={`/app/customers/${d.customer.id}`} /></Grid>
      <Card title={t("Lines")} pad={false}>
        <DataTable rows={d.lines} cols={[{ key: "p", label: "Product", render: (r) => `${r.product}${r.grade ? " · " + r.grade : ""}` }, { key: "f", label: "Packaging", render: (r) => r.fmt ?? t("Loose") }, { key: "q", label: "Ordered", align: "end", render: (r) => `${r.l.quantity} ${r.fmt ? t("units") : "kg"}` }, { key: "dq", label: "Delivered", align: "end", render: (r) => r.l.deliveredQty }, { key: "pr", label: "Unit price", align: "end", render: (r) => fmtMoney(r.l.unitPrice, o.currency) }, { key: "t", label: "Total", align: "end", render: (r) => fmtMoney(r.l.lineTotal, o.currency) }]} />
        <div className="border-t border-[var(--line)] p-4 text-sm"><KV items={[[t("Subtotal"), fmtMoney(o.subtotal, o.currency)], [t("Discount"), fmtMoney(o.discount, o.currency)], [t("Transportation"), fmtMoney(o.transport, o.currency)], [t("Other charges"), fmtMoney(o.otherCharges, o.currency)], [t("Total"), <b key="t">{fmtMoney(o.total, o.currency)}</b>]]} /></div>
      </Card>
      {canDeliver && (
        <Card title={t("Confirm stock dispatch (delivery note)")} className="mt-4">
          <ActionForm action={dispatchAction} submit="Confirm dispatch" resetOnSuccess confirm="Confirm dispatch? Inventory will be reduced.">
            <input type="hidden" name="orderId" value={id} />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{d.lines.filter((r) => r.l.quantity - r.l.deliveredQty > 0.0005).map((r) => <Field key={r.l.id} label={`${r.product}${r.grade ? " · " + r.grade : ""}${r.fmt ? " · " + r.fmt : ""} — ${t("remaining")} ${r.l.quantity - r.l.deliveredQty}`} name={`qty_${r.l.id}`} type="number" min={0} max={r.l.quantity - r.l.deliveredQty} />)}</div>
            <div className="mt-3"><FormGrid cols={3}><Field label="Delivery date" name="deliveryDate" type="date" required defaultValue={today()} /><Field label="Transporter / vehicle" name="transporter" /><Field label="Notes" name="notes" /></FormGrid></div>
          </ActionForm>
          <p className="mt-2 text-xs text-slate-500">{t("Stock is allocated automatically using")} {s.tenant!.allocationStrategy}. {t("Each line records the lots it came from.")}</p>
        </Card>)}
      <Card title={t("Delivery notes")} className="mt-4" pad={false}>
        <DataTable rows={d.dels} empty="No deliveries yet." cols={[{ key: "r", label: "Reference", render: (r) => r.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.deliveryDate) }, { key: "tr", label: "Transporter", render: (r) => r.transporter }, { key: "lots", label: "Lots / quantities", render: (r) => d.dl.filter((x) => x.x.deliveryId === r.id).map((x) => `${x.lot}: ${x.x.units ? x.x.units + "u" : fmtKg(x.x.kg)}`).join(" · ") }, { key: "p", label: "", render: (r) => <Link className="text-brand-700 hover:underline" href={`/app/sales/${id}/doc/delivery?n=${r.id}`}>🖨 {t("Print")}</Link> }]} />
      </Card>
      <Card title={t("Invoices & payments")} className="mt-4" pad={false}>
        <DataTable rows={d.invs} empty="No invoices yet." cols={[{ key: "r", label: "Invoice", render: (r) => r.reference }, { key: "d", label: "Issued", render: (r) => fmtDate(r.issueDate) }, { key: "du", label: "Due", render: (r) => fmtDate(r.dueDate) }, { key: "t", label: "Total", align: "end", render: (r) => fmtMoney(r.total, r.currency) }, { key: "pd", label: "Paid", align: "end", render: (r) => fmtMoney(r.paidBase / r.fxRate, r.currency) }, { key: "s", label: "Status", render: (r) => <StatusBadge value={r.status} /> },
          { key: "a", label: "", render: (r) => <span className="flex flex-wrap gap-2"><Link className="text-brand-700 hover:underline" href={`/app/sales/${id}/doc/invoice?n=${r.id}`}>🖨 {t("Print")}</Link>{r.status === "unpaid" && w && <ActionForm action={voidInvoiceAction} submit="Void" compact danger confirm="Void this invoice?"><input type="hidden" name="invoiceId" value={r.id} /></ActionForm>}</span> }]} />
        {w && o.status !== "quotation" && o.status !== "cancelled" && o.total - invoiced > 0.01 && (
          <div className="border-t border-[var(--line)] p-4"><ActionForm action={invoiceAction} submit="Create invoice" resetOnSuccess><input type="hidden" name="orderId" value={id} /><FormGrid cols={3}><Field label="Issue date" name="issueDate" type="date" required defaultValue={today()} /><Field label="Due date" name="dueDate" type="date" /><Field label={`Amount (empty = remaining ${(o.total - invoiced).toFixed(3)})`} name="amount" type="number" min={0} /></FormGrid></ActionForm></div>)}
        {can(s, "finance.payments") && d.invs.filter((i) => ["unpaid", "partial"].includes(i.status)).map((inv) => (
          <div key={inv.id} className="border-t border-[var(--line)] p-4"><div className="mb-2 text-sm font-semibold">{t("Receive payment")} — {inv.reference} ({t("outstanding")} {fmtMoney(inv.totalBase - inv.paidBase, base)})</div>
            <ActionForm action={customerPaymentAction} submit="Record payment" resetOnSuccess><input type="hidden" name="invoiceId" value={inv.id} /><FormGrid cols={3}><Field label="Amount" name="amount" type="number" required min={0} /><Field label="Currency" name="currency" type="select" required defaultValue={inv.currency} options={d.currencies} /><Field label="Rate (optional)" name="fxRate" type="number" /><Field label="Method" name="method" type="select" required defaultValue="cash" options={["cash", "bank_transfer", "cheque", "other"]} /><Field label="Date" name="paidAt" type="date" required defaultValue={today()} /><Field label="Notes" name="notes" /></FormGrid></ActionForm></div>))}
        {d.pays.length > 0 && <div className="border-t border-[var(--line)]"><DataTable rows={d.pays} cols={[{ key: "r", label: "Receipt", render: (r) => r.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.paidAt) }, { key: "m", label: "Method", render: (r) => t(r.method) }, { key: "a", label: "Amount", align: "end", render: (r) => fmtMoney(r.amount, r.currency) }, { key: "p", label: "", render: (r) => <Link className="text-brand-700 hover:underline" href={`/app/sales/${id}/doc/receipt?n=${r.id}`}>🖨 {t("Receipt")}</Link> }]} /></div>}
      </Card>
      <div className="mt-4"><Attachments s={s} entityType="order" entityId={id} /></div>
    </>
  );
}
