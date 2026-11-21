import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, StatusBadge, Grid, Stat } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { loadOptions } from "@/lib/entities";
import { customers, invoices, salesOrders } from "@/db/schema";
import { fmtDate, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("sales"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const conds = [eq(salesOrders.tenantId, ctx.tenantId)];
    if (sp.status) conds.push(eq(salesOrders.status, sp.status as "confirmed"));
    if (sp.customerId) conds.push(eq(salesOrders.customerId, sp.customerId));
    if (sp.saleType) conds.push(eq(salesOrders.saleType, sp.saleType as "local"));
    if (sp.from) conds.push(gte(salesOrders.orderDate, sp.from)); if (sp.to) conds.push(lte(salesOrders.orderDate, sp.to));
    const rows = await tx.select({ o: salesOrders, customer: customers.name, invoiced: sql<number>`coalesce((select sum(total_base) from ${invoices} i where i.order_id = ${salesOrders.id} and i.status <> 'void'),0)::float`, paid: sql<number>`coalesce((select sum(paid_base) from ${invoices} i where i.order_id = ${salesOrders.id} and i.status <> 'void'),0)::float` })
      .from(salesOrders).innerJoin(customers, eq(customers.id, salesOrders.customerId)).where(and(...conds)).orderBy(desc(salesOrders.orderDate), desc(salesOrders.createdAt)).limit(300);
    return { rows, customers: await loadOptions(tx, ctx, "customers") };
  });
  const live = d.rows.filter((r) => !["cancelled", "quotation"].includes(r.o.status));
  return (
    <>
      <PageHeader title="Sales" actions={can(s, "sales.manage") ? <LinkButton href="/app/sales/new">+ {t("New quotation / order")}</LinkButton> : undefined} />
      <Grid cols={4} className="mb-4"><Stat label={t("Quotations")} value={d.rows.filter((r) => r.o.status === "quotation").length} /><Stat label={t("Orders to deliver")} value={d.rows.filter((r) => ["confirmed", "partially_delivered"].includes(r.o.status)).length} tone="warn" /><Stat label={t("Sales value")} value={fmtMoney(live.reduce((a, r) => a + r.o.totalBase, 0), base)} /><Stat label={t("Outstanding")} value={fmtMoney(live.reduce((a, r) => a + r.invoiced - r.paid, 0), base)} /></Grid>
      <FilterBar values={sp} filters={[{ name: "status", label: "Status", options: ["quotation", "confirmed", "partially_delivered", "delivered", "cancelled"] }, { name: "customerId", label: "Customer", options: d.customers }, { name: "saleType", label: "Type", options: ["local", "wholesale", "export"] }, { name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }]} />
      <Card pad={false}><DataTable rowHref={(r) => `/app/sales/${r.o.id}`} rows={d.rows} cols={[{ key: "r", label: "Reference", render: (r) => r.o.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.o.orderDate) }, { key: "c", label: "Customer", render: (r) => r.customer }, { key: "t", label: "Type", render: (r) => t(r.o.saleType) }, { key: "s", label: "Status", render: (r) => <StatusBadge value={r.o.status} /> },
        { key: "tot", label: "Total", align: "end", render: (r) => fmtMoney(r.o.total, r.o.currency) }, { key: "inv", label: "Invoiced", align: "end", render: (r) => fmtMoney(r.invoiced, base) }, { key: "p", label: "Paid", align: "end", render: (r) => fmtMoney(r.paid, base) }]} /></Card>
    </>
  );
}
