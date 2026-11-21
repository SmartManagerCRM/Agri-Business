import { desc, eq } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, DataTable } from "@/components/ui";
import { subscriptionPayments, tenants } from "@/db/schema";
import { fmtDate } from "@/lib/money";

export default async function PaymentsPage() {
  await requireSuperAdmin();
  const rows = await withBypass((tx) => tx.select({ p: subscriptionPayments, tenant: tenants.name }).from(subscriptionPayments).innerJoin(tenants, eq(tenants.id, subscriptionPayments.tenantId)).orderBy(desc(subscriptionPayments.paidAt)).limit(300));
  const totals = new Map<string, number>(); for (const r of rows) totals.set(r.p.currency, (totals.get(r.p.currency) ?? 0) + r.p.amount);
  return (<><PageHeader title="Subscription payments" subtitle={[...totals].map(([c, v]) => `${v.toFixed(2)} ${c}`).join(" · ") || undefined} /><Card pad={false}><DataTable rows={rows} cols={[{ key: "d", label: "Date", render: (r) => fmtDate(r.p.paidAt) }, { key: "t", label: "Subscriber", render: (r) => r.tenant }, { key: "a", label: "Amount", align: "end", render: (r) => `${r.p.amount} ${r.p.currency}` }, { key: "m", label: "Method", render: (r) => r.p.method }, { key: "r", label: "Reference", render: (r) => r.p.reference }]} /></Card></>);
}
