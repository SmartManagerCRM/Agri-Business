import { notFound } from "next/navigation";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, KV, StatusBadge, Grid, Stat, LinkButton } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { Attachments } from "@/components/Attachments";
import { payments, products, purchaseLots, purchases, suppliers } from "@/db/schema";
import { fmtDate, fmtKg, fmtMoney, today } from "@/lib/money";
import { cancelPurchaseAction, paySupplierAction } from "@/app/actions/purchasing";
import { loadOptions } from "@/lib/entities";
import { getT } from "@/lib/i18n/server";

export default async function PurchaseDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("purchases"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ p: purchases, supplier: suppliers.name, product: products.name }).from(purchases).innerJoin(suppliers, eq(suppliers.id, purchases.supplierId)).innerJoin(products, eq(products.id, purchases.productId)).where(and(eq(purchases.id, id), eq(purchases.tenantId, ctx.tenantId)));
    if (!r) return null;
    const [lot] = await tx.select().from(purchaseLots).where(eq(purchaseLots.purchaseId, id));
    const pays = await tx.select().from(payments).where(and(eq(payments.targetType, "purchase"), eq(payments.targetId, id))).orderBy(desc(payments.paidAt));
    return { ...r, lot, pays, currencies: await loadOptions(tx, ctx, "currencies") };
  });
  if (!d) notFound();
  const { p, lot } = d; const outstanding = p.totalAmountBase - p.paidBase;
  return (
    <>
      <PageHeader title={p.reference} subtitle={`${d.supplier} · ${d.product}`} back={{ href: "/app/purchases", label: "Purchases" }} actions={<>
        <Link href={`/app/lots/${lot.id}`} className="btn-ghost">🏷 {lot.lotNo}</Link>
        {lot.status === "pending_reception" && can(s, "reception.manage") && <LinkButton href={`/app/reception/${lot.id}`} variant="accent">📥 {t("Receive goods")}</LinkButton>}
        {p.status === "ordered" && p.paidBase === 0 && can(s, "purchases.manage") && <ActionForm action={cancelPurchaseAction} submit="Cancel purchase" compact danger confirm="Cancel this purchase?"><input type="hidden" name="purchaseId" value={p.id} /></ActionForm>}</>} />
      <Grid cols={4} className="mb-4">
        <Stat label={t("Total acquisition cost")} value={fmtMoney(lot.totalCostBase, base)} hint={`${t("Product")} ${fmtMoney(lot.productCostBase, base)} + ${t("expenses")} ${fmtMoney(lot.expensesCostBase, base)}`} />
        <Stat label={t("Cost per accepted kg")} value={lot.acceptedKg > 0 ? fmtMoney(lot.costPerKgBase, base) : "—"} hint={lot.acceptedKg > 0 ? undefined : t("Available after reception")} />
        <Stat label={t("Paid")} value={fmtMoney(p.paidBase, base)} hint={<StatusBadge value={p.paymentStatus} />} tone="good" />
        <Stat label={t("Outstanding")} value={fmtMoney(outstanding, base)} tone={outstanding > 0.01 ? "warn" : "good"} hint={p.dueDate ? `${t("Due")} ${fmtDate(p.dueDate)}` : undefined} />
      </Grid>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Purchase details")}><KV items={[[t("Date"), fmtDate(p.purchaseDate)], [t("Variety"), p.varietyName], [t("Origin"), p.origin], [t("Quantity"), fmtKg(p.quantityKg)], [t("Price per kg"), fmtMoney(p.pricePerKg, p.currency)], [t("Currency / rate"), `${p.currency} @ ${p.fxRate}`],
          [t("Product amount"), fmtMoney(p.productAmount, p.currency)], [t("Transportation"), fmtMoney(p.transportCost, p.currency)], [t("Loading"), fmtMoney(p.loadingCost, p.currency)], [t("Unloading"), fmtMoney(p.unloadingCost, p.currency)], [t("Commission"), fmtMoney(p.commission, p.currency)], [t("Other"), fmtMoney(p.otherCosts, p.currency)],
          [t("Total"), <b key="t">{fmtMoney(p.totalAmount, p.currency)}</b>]]} />{p.notes && <p className="mt-3 text-sm text-slate-600">{p.notes}</p>}</Card>
        <Card title={t("Quantities")}><KV items={[[t("Gross purchased"), fmtKg(lot.grossKg)], [t("Received"), fmtKg(lot.receivedKg)], [t("Accepted (net acquired)"), fmtKg(lot.acceptedKg)], [t("Rejected"), fmtKg(lot.rejectedKg)], [t("Damaged"), fmtKg(lot.damagedKg)], [t("Reception"), <StatusBadge key="s" value={lot.status} />]]} /></Card>
      </div>
      <Card title={t("Supplier payments")} className="mt-4" pad={false}>
        <DataTable rows={d.pays} empty="No payments yet." cols={[{ key: "ref", label: "Reference", render: (x) => x.reference }, { key: "date", label: "Date", render: (x) => fmtDate(x.paidAt) }, { key: "m", label: "Method", render: (x) => t(x.method) }, { key: "a", label: "Amount", align: "end", render: (x) => fmtMoney(x.amount, x.currency) }, { key: "b", label: "In base currency", align: "end", render: (x) => `${fmtMoney(x.amountBase, base)} @ ${x.fxRate}` }]} />
        {can(s, "finance.payments") && p.status !== "cancelled" && outstanding > 0.01 && (
          <div className="border-t border-[var(--line)] p-4"><ActionForm action={paySupplierAction} submit="Record payment" resetOnSuccess><input type="hidden" name="purchaseId" value={p.id} />
            <FormGrid cols={3}><Field label="Amount" name="amount" type="number" required min={0} /><Field label="Currency" name="currency" type="select" required defaultValue={p.currency} options={d.currencies} /><Field label="Rate (optional)" name="fxRate" type="number" />
              <Field label="Method" name="method" type="select" required defaultValue="cash" options={["cash", "bank_transfer", "cheque", "other"]} /><Field label="Date" name="paidAt" type="date" required defaultValue={today()} /><Field label="Notes" name="notes" /></FormGrid></ActionForm></div>)}
      </Card>
      <div className="mt-4"><Attachments s={s} entityType="purchase" entityId={p.id} kinds={["invoice", "contract", "document", "photo"]} /></div>
    </>
  );
}
