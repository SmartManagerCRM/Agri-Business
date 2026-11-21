import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PrintButton } from "@/components/PrintButton";
import { customers, deliveries, deliveryLines, grades, invoices, packagingFormats, payments, products, purchaseLots, salesOrderLines, salesOrders } from "@/db/schema";
import { fmtDate, fmtMoney, fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import { DocShell } from "@/components/DocShell";

const TITLES: Record<string, string> = { quotation: "QUOTATION", order: "SALES ORDER", delivery: "DELIVERY NOTE", invoice: "INVOICE", receipt: "PAYMENT RECEIPT" };

export default async function DocPage({ params, searchParams }: { params: Promise<{ id: string; kind: string }>; searchParams: Promise<{ n?: string }> }) {
  const { id, kind } = await params; const { n } = await searchParams;
  if (!TITLES[kind] || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("sales"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ o: salesOrders, c: customers }).from(salesOrders).innerJoin(customers, eq(customers.id, salesOrders.customerId)).where(and(eq(salesOrders.id, id), eq(salesOrders.tenantId, ctx.tenantId)));
    if (!r) return null;
    const lines = await tx.select({ l: salesOrderLines, product: products.name, grade: grades.name, fmt: packagingFormats.name }).from(salesOrderLines).innerJoin(products, eq(products.id, salesOrderLines.productId)).leftJoin(grades, eq(grades.id, salesOrderLines.gradeId)).leftJoin(packagingFormats, eq(packagingFormats.id, salesOrderLines.packagingFormatId)).where(eq(salesOrderLines.orderId, id));
    const del = kind === "delivery" && n ? (await tx.select().from(deliveries).where(and(eq(deliveries.id, n), eq(deliveries.orderId, id))))[0] : null;
    const dl = del ? await tx.select({ x: deliveryLines, lot: purchaseLots.lotNo, product: products.name, grade: grades.name, fmt: packagingFormats.name }).from(deliveryLines).innerJoin(purchaseLots, eq(purchaseLots.id, deliveryLines.lotId)).innerJoin(products, eq(products.id, deliveryLines.productId)).leftJoin(grades, eq(grades.id, deliveryLines.gradeId)).leftJoin(packagingFormats, eq(packagingFormats.id, deliveryLines.packagingFormatId)).where(eq(deliveryLines.deliveryId, del.id)) : [];
    const inv = kind === "invoice" && n ? (await tx.select().from(invoices).where(and(eq(invoices.id, n), eq(invoices.orderId, id))))[0] : null;
    const pay = kind === "receipt" && n ? (await tx.select().from(payments).where(eq(payments.id, n)))[0] : null;
    return { ...r, lines, del, dl, inv, pay };
  });
  if (!d || (kind === "delivery" && !d.del) || (kind === "invoice" && !d.inv) || (kind === "receipt" && !d.pay)) notFound();
  const { o, c } = d; const ref = d.del?.reference ?? d.inv?.reference ?? d.pay?.reference ?? o.reference;
  const date = d.del?.deliveryDate ?? d.inv?.issueDate ?? d.pay?.paidAt ?? o.orderDate;
  return (
    <div>
      <div className="no-print mb-4 flex justify-end"><PrintButton /></div>
      <DocShell tenant={s.tenant!} title={t(TITLES[kind])} reference={ref} date={fmtDate(date)} party={{ label: t("Customer"), name: c.companyName ? `${c.name} — ${c.companyName}` : c.name, lines: [c.address, c.country, c.phone, c.taxId ? `${t("Tax ID")}: ${c.taxId}` : null].filter(Boolean) as string[] }} extra={kind !== "quotation" && kind !== "order" ? `${t("Order")}: ${o.reference}` : o.validUntil ? `${t("Valid until")}: ${fmtDate(o.validUntil)}` : undefined}>
        {kind === "delivery" ? (
          <table className="w-full text-sm"><thead><tr className="border-b-2 border-slate-800 text-start"><th className="py-2 text-start">{t("Description")}</th><th className="text-start">{t("Lot")}</th><th className="text-end">{t("Quantity")}</th></tr></thead><tbody>{d.dl.map((x) => <tr key={x.x.id} className="border-b"><td className="py-1.5">{x.product}{x.grade ? ` · ${x.grade}` : ""}{x.fmt ? ` · ${x.fmt}` : ""}</td><td>{x.lot}</td><td className="text-end">{x.x.units ? `${x.x.units} ${t("units")} (${fmtKg(x.x.kg)})` : fmtKg(x.x.kg)}</td></tr>)}</tbody></table>
        ) : kind === "receipt" ? (
          <div className="py-6 text-base"><p>{t("Received from")} <b>{c.name}</b> {t("the sum of")} <b>{fmtMoney(d.pay!.amount, d.pay!.currency)}</b> {t("by")} {t(d.pay!.method)}.</p><p className="mt-2 text-sm text-slate-600">{t("Invoice")}: {d.inv?.reference ?? ""} · {t("Rate")}: {d.pay!.fxRate}</p></div>
        ) : (<>
          <table className="w-full text-sm"><thead><tr className="border-b-2 border-slate-800"><th className="py-2 text-start">{t("Description")}</th><th className="text-end">{t("Quantity")}</th><th className="text-end">{t("Unit price")}</th><th className="text-end">{t("Total")}</th></tr></thead>
            <tbody>{d.lines.map((r) => <tr key={r.l.id} className="border-b"><td className="py-1.5">{r.product}{r.grade ? ` · ${r.grade}` : ""}{r.fmt ? ` · ${r.fmt}` : ` (${t("loose")})`}</td><td className="text-end">{r.l.quantity} {r.fmt ? t("units") : "kg"}</td><td className="text-end">{fmtMoney(r.l.unitPrice, o.currency)}</td><td className="text-end">{fmtMoney(r.l.lineTotal, o.currency)}</td></tr>)}</tbody></table>
          <div className="ms-auto mt-4 w-72 space-y-1 text-sm">
            <div className="flex justify-between"><span>{t("Subtotal")}</span><span>{fmtMoney(o.subtotal, o.currency)}</span></div>
            {o.discount > 0 && <div className="flex justify-between"><span>{t("Discount")}</span><span>-{fmtMoney(o.discount, o.currency)}</span></div>}
            {o.transport > 0 && <div className="flex justify-between"><span>{t("Transportation")}</span><span>{fmtMoney(o.transport, o.currency)}</span></div>}
            {o.otherCharges > 0 && <div className="flex justify-between"><span>{t("Other charges")}</span><span>{fmtMoney(o.otherCharges, o.currency)}</span></div>}
            <div className="flex justify-between border-t-2 border-slate-800 pt-1 text-base font-bold"><span>{kind === "invoice" ? t("Invoice amount") : t("Total")}</span><span>{fmtMoney(kind === "invoice" ? d.inv!.total : o.total, o.currency)}</span></div>
            {kind === "invoice" && d.inv && <div className="flex justify-between text-xs text-slate-600"><span>{t("Due")}</span><span>{fmtDate(d.inv.dueDate)}</span></div>}
          </div></>)}
        {o.notes && <p className="mt-6 text-xs text-slate-600">{o.notes}</p>}
      </DocShell>
    </div>
  );
}
