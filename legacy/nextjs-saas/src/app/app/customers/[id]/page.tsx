import { notFound } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, LinkButton, KV } from "@/components/ui";
import { Attachments } from "@/components/Attachments";
import { Statement } from "@/components/Statement";
import { PrintButton } from "@/components/PrintButton";
import { customers, invoices, payments, salesOrders } from "@/db/schema";
import { fmtDate, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("customers"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [c] = await tx.select().from(customers).where(and(eq(customers.id, id), eq(customers.tenantId, ctx.tenantId)));
    if (!c) return null;
    return { c, orders: await tx.select().from(salesOrders).where(eq(salesOrders.customerId, id)).orderBy(desc(salesOrders.orderDate)), invs: (await tx.select().from(invoices).where(eq(invoices.customerId, id))).filter((i) => i.status !== "void"), pays: await tx.select().from(payments).where(and(eq(payments.partyId, id), eq(payments.partyType, "customer"))) };
  });
  if (!d) notFound();
  const total = d.invs.reduce((a, i) => a + i.totalBase, 0), paid = d.invs.reduce((a, i) => a + i.paidBase, 0);
  const stmt = [...d.invs.map((i) => ({ id: i.id, date: i.issueDate, ref: i.reference, desc: t("Invoice"), debit: i.totalBase, credit: 0 })), ...d.pays.map((p) => ({ id: p.id, date: p.paidAt, ref: p.reference, desc: `${t("Payment")} (${t(p.method)})`, debit: 0, credit: p.amountBase }))];
  return (
    <>
      <PageHeader title={d.c.name} subtitle={d.c.companyName ?? undefined} back={{ href: "/app/data/customers", label: "Customers" }} actions={<>{can(s, "customers.manage") && <LinkButton href={`/app/data/customers/${id}`} variant="ghost">{t("Edit")}</LinkButton>}{can(s, "sales.manage") && <LinkButton href={`/app/sales/new?customerId=${id}`}>+ {t("New quotation / order")}</LinkButton>}<PrintButton label="Print statement" /></>} />
      <Grid cols={4} className="mb-4"><Stat label={t("Total invoiced")} value={fmtMoney(total, base)} /><Stat label={t("Paid")} value={fmtMoney(paid, base)} tone="good" /><Stat label={t("Outstanding balance")} value={fmtMoney(total - paid, base)} tone={total - paid > 0.01 ? "warn" : "good"} /><Stat label={t("Orders")} value={d.orders.length} /></Grid>
      <div className="grid gap-4 lg:grid-cols-2"><Card title={t("Contact")}><KV items={[[t("Type"), t(d.c.customerType)], [t("Phone"), d.c.phone], [t("Email"), d.c.email], [t("Address"), d.c.address], [t("Country"), d.c.country], [t("Tax information"), d.c.taxId], [t("Payment terms"), `${d.c.paymentTermsDays} d`]]} /></Card><Attachments s={s} entityType="customer" entityId={id} /></div>
      <Card title={t("Account statement")} className="mt-4" pad={false}><Statement rows={stmt} currency={base} debitLabel="Invoiced" creditLabel="Payments" /></Card>
      <Card title={t("Sales history")} className="mt-4" pad={false}><DataTable rowHref={(r) => `/app/sales/${r.id}`} rows={d.orders} cols={[{ key: "r", label: "Reference", render: (r) => r.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.orderDate) }, { key: "t", label: "Type", render: (r) => t(r.saleType) }, { key: "s", label: "Status", render: (r) => <StatusBadge value={r.status} /> }, { key: "tot", label: "Total", align: "end", render: (r) => fmtMoney(r.total, r.currency) }]} /></Card>
    </>
  );
}
