import { notFound } from "next/navigation";
import { desc, eq, sql } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, KV } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { plans, subscriptionPayments, tenants, users } from "@/db/schema";
import { recordSubscriptionPaymentAction, resetUserPasswordAction, tenantPlanAction, tenantStatusAction } from "@/app/actions/admin";
import { fmtDate, fmtDateTime, today } from "@/lib/money";

export const dynamic = "force-dynamic";
export default async function TenantAdmin({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  await requireSuperAdmin();
  const d = await withBypass(async (tx) => {
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, id)); if (!t) return null;
    const us = await tx.select({ id: users.id, name: users.name, email: users.email, role: users.roleKey, active: users.active, last: users.lastLoginAt }).from(users).where(eq(users.tenantId, id));
    const usage = (await tx.execute(sql`select (select count(*)::int from purchases where tenant_id = ${id}) as purchases, (select count(*)::int from sales_orders where tenant_id = ${id}) as sales, (select count(*)::int from products where tenant_id = ${id}) as products, (select count(*)::int from crates where tenant_id = ${id}) as crates, (select count(*)::int from inventory_transactions where tenant_id = ${id}) as movements`)).rows[0] as Record<string, number>;
    return { t, us, usage, plans: await tx.select().from(plans).orderBy(plans.sortOrder), pays: await tx.select().from(subscriptionPayments).where(eq(subscriptionPayments.tenantId, id)).orderBy(desc(subscriptionPayments.paidAt)) };
  });
  if (!d) notFound();
  const { t } = d;
  return (
    <>
      <PageHeader title={t.name} subtitle={`${t.slug} · ${t.baseCurrency}`} back={{ href: "/admin/tenants", label: "Subscribers" }} actions={<StatusBadge value={t.status} />} />
      <Grid cols={4} className="mb-4"><Stat label="Users" value={d.us.length} /><Stat label="Products" value={d.usage.products} /><Stat label="Purchases / Sales" value={`${d.usage.purchases} / ${d.usage.sales}`} /><Stat label="Stock movements" value={d.usage.movements} hint={`${d.usage.crates} crates`} /></Grid>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Account status"><div className="flex flex-wrap gap-2">{(["active", "trial", "suspended", "cancelled"] as const).map((s) => <ActionForm key={s} action={tenantStatusAction} submit={s === "active" ? "Activate" : s === "trial" ? "Set trial" : s === "suspended" ? "Suspend" : "Cancel"} compact danger={s === "suspended" || s === "cancelled"}><input type="hidden" name="tenantId" value={t.id} /><input type="hidden" name="status" value={s} /></ActionForm>)}</div><div className="mt-3"><KV items={[["Created", fmtDate(t.createdAt)], ["Trial ends", fmtDate(t.trialEndsAt)], ["Language", t.defaultLanguage]]} /></div></Card>
        <Card title="Plan & trial"><ActionForm action={tenantPlanAction} submit="Apply plan"><input type="hidden" name="tenantId" value={t.id} /><FormGrid><Field label="Plan" name="planId" type="select" required defaultValue={t.planId ?? undefined} options={d.plans.map((p) => ({ value: p.id, label: `${p.name} (${p.priceMonthly} ${p.currency}/mo)` }))} /><Field label="Billing cycle" name="billingCycle" type="select" required defaultValue="monthly" options={["monthly", "yearly"]} /><Field label="Set trial end date (optional)" name="trialEndsAt" type="date" /></FormGrid></ActionForm></Card>
      </div>
      <Card title="Record subscription payment" className="mt-4"><ActionForm action={recordSubscriptionPaymentAction} submit="Record payment" resetOnSuccess><input type="hidden" name="tenantId" value={t.id} /><FormGrid cols={3}><Field label="Amount" name="amount" type="number" required min={0} /><Field label="Currency" name="currency" type="select" required defaultValue={d.plans[0]?.currency ?? "USD"} options={["USD", "EUR", "TND", "SAR", "GBP"]} /><Field label="Method" name="method" type="select" required options={["bank_transfer", "card", "cash", "other"]} /><Field label="Reference" name="reference" /><Field label="Date" name="paidAt" type="date" required defaultValue={today()} /><Field label="Extend access by (days)" name="extendDays" type="number" defaultValue={30} /><Field label="Activate the account" name="activate" type="checkbox" defaultValue={true} /><Field label="Notes" name="notes" span={2} /></FormGrid></ActionForm></Card>
      <Card title="Payments" className="mt-4" pad={false}><DataTable rows={d.pays} cols={[{ key: "d", label: "Date", render: (r) => fmtDate(r.paidAt) }, { key: "a", label: "Amount", align: "end", render: (r) => `${r.amount} ${r.currency}` }, { key: "m", label: "Method", render: (r) => r.method }, { key: "r", label: "Reference", render: (r) => r.reference }]} /></Card>
      <Card title="Users" className="mt-4" pad={false}><DataTable rows={d.us} cols={[{ key: "n", label: "Name", render: (r) => r.name }, { key: "e", label: "Email", render: (r) => r.email }, { key: "r", label: "Role", render: (r) => r.role }, { key: "a", label: "Active", render: (r) => (r.active ? "✓" : "—") }, { key: "l", label: "Last sign-in", render: (r) => fmtDateTime(r.last) },
        { key: "p", label: "Reset password", render: (r) => <ActionForm action={resetUserPasswordAction} submit="Reset" compact><input type="hidden" name="userId" value={r.id} /><input type="password" name="password" placeholder="new password (10+)" className="input !w-44 !py-1 text-xs" autoComplete="new-password" /></ActionForm> }]} /></Card>
    </>
  );
}
