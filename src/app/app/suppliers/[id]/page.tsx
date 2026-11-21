import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, LinkButton, KV } from "@/components/ui";
import { Attachments } from "@/components/Attachments";
import { Statement } from "@/components/Statement";
import { PrintButton } from "@/components/PrintButton";
import { payments, products, purchaseLots, purchases, suppliers } from "@/db/schema";
import { fmtDate, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function SupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("suppliers"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [sup] = await tx.select().from(suppliers).where(and(eq(suppliers.id, id), eq(suppliers.tenantId, ctx.tenantId)));
    if (!sup) return null;
    const pur = await tx.select({ p: purchases, product: products.name, lot: purchaseLots.lotNo }).from(purchases).innerJoin(products, eq(products.id, purchases.productId)).innerJoin(purchaseLots, eq(purchaseLots.purchaseId, purchases.id)).where(and(eq(purchases.supplierId, id), eq(purchases.status, "ordered").if === undefined ? eq(purchases.supplierId, id) : eq(purchases.supplierId, id))).orderBy(desc(purchases.purchaseDate));
    const pays = await tx.select().from(payments).where(and(eq(payments.partyId, id), eq(payments.partyType, "supplier")));
    return { sup, pur: pur.filter((x) => x.p.status !== "cancelled"), pays };
  });
  if (!d) notFound();
  const total = d.pur.reduce((a, x) => a + x.p.totalAmountBase, 0), paid = d.pur.reduce((a, x) => a + x.p.paidBase, 0);
  const stmt = [...d.pur.map((x) => ({ id: x.p.id, date: x.p.purchaseDate, ref: x.p.reference, desc: `${x.product} ${fmtKg(x.p.quantityKg)} (${x.lot})`, debit: x.p.totalAmountBase, credit: 0 })), ...d.pays.map((p) => ({ id: p.id, date: p.paidAt, ref: p.reference, desc: `${t("Payment")} (${t(p.method)})`, debit: 0, credit: p.amountBase }))];
  return (
    <>
      <PageHeader title={d.sup.name} subtitle={d.sup.companyName ?? undefined} back={{ href: "/app/data/suppliers", label: "Suppliers" }} actions={<>{can(s, "suppliers.manage") && <LinkButton href={`/app/data/suppliers/${id}`} variant="ghost">{t("Edit")}</LinkButton>}{can(s, "purchases.manage") && <LinkButton href="/app/purchases/new">+ {t("New purchase")}</LinkButton>}<PrintButton label="Print statement" /></>} />
      <Grid cols={4} className="mb-4"><Stat label={t("Total purchases")} value={fmtMoney(total, base)} hint={`${d.pur.length} ${t("purchases")}`} /><Stat label={t("Paid")} value={fmtMoney(paid, base)} tone="good" /><Stat label={t("Outstanding balance")} value={fmtMoney(total - paid, base)} tone={total - paid > 0.01 ? "warn" : "good"} /><Stat label={t("Payment terms")} value={`${d.sup.paymentTermsDays} d`} /></Grid>
      <div className="grid gap-4 lg:grid-cols-2"><Card title={t("Contact")}><KV items={[[t("Contact person"), d.sup.contactPerson], [t("Telephone"), d.sup.phone], [t("Email"), d.sup.email], [t("Address"), d.sup.address], [t("Country"), d.sup.country], [t("Tax ID"), d.sup.taxId], [t("Bank"), d.sup.bankInfo], [t("Products supplied"), d.sup.productsSupplied]]} /></Card>
        <Attachments s={s} entityType="supplier" entityId={id} kinds={["contract", "invoice", "document"]} /></div>
      <Card title={t("Account statement")} className="mt-4" pad={false}><Statement rows={stmt} currency={base} debitLabel="Purchases" creditLabel="Payments" /></Card>
      <Card title={t("Purchase history")} className="mt-4" pad={false}><DataTable rowHref={(r) => `/app/purchases/${r.p.id}`} rows={d.pur} cols={[{ key: "r", label: "Reference", render: (r) => r.p.reference }, { key: "l", label: "Lot", render: (r) => r.lot }, { key: "d", label: "Date", render: (r) => fmtDate(r.p.purchaseDate) }, { key: "p", label: "Product", render: (r) => r.product }, { key: "q", label: "Quantity", align: "end", render: (r) => fmtKg(r.p.quantityKg) }, { key: "t", label: "Total", align: "end", render: (r) => fmtMoney(r.p.totalAmountBase, base) }, { key: "s", label: "Payment", render: (r) => <StatusBadge value={r.p.paymentStatus} /> }]} /></Card>
    </>
  );
}
