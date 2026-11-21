import Link from "next/link";
import { sql } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge } from "@/components/ui";
import { fmtDate } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function AdminHome() {
  await requireSuperAdmin(); const t = await getT();
  const d = await withBypass(async (tx) => {
    const q = async <T,>(s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as T[];
    const [counts] = await q<{ total: number; trial: number; active: number; suspended: number; users: number }>(sql`select count(*)::int as total, count(*) filter (where status='trial')::int as trial, count(*) filter (where status='active')::int as active, count(*) filter (where status in ('suspended','cancelled'))::int as suspended, (select count(*)::int from users where tenant_id is not null) as users from tenants`);
    const mrr = await q<{ currency: string; v: number }>(sql`select p.currency, sum(case when s.billing_cycle = 'yearly' then p.price_yearly / 12 else p.price_monthly end)::float8 as v from tenants t join plans p on p.id = t.plan_id join subscriptions s on s.tenant_id = t.id and s.status = 'active' where t.status = 'active' group by p.currency`);
    const recent = await q<{ id: string; name: string; status: string; plan: string; created_at: string; trial_ends_at: string | null }>(sql`select t.id, t.name, t.status, coalesce(p.name,'—') as plan, t.created_at, t.trial_ends_at from tenants t left join plans p on p.id = t.plan_id order by t.created_at desc limit 8`);
    const ending = await q<{ id: string; name: string; trial_ends_at: string }>(sql`select id, name, trial_ends_at from tenants where status = 'trial' and trial_ends_at < now() + interval '7 days' order by trial_ends_at limit 8`);
    const [tickets] = await q<{ n: number }>(sql`select count(*)::int as n from support_tickets where status in ('open','in_progress')`);
    return { counts, mrr, recent, ending, tickets };
  });
  return (
    <>
      <PageHeader title="Platform overview" />
      <Grid cols={4} className="mb-4"><Stat label={t("Subscribers")} value={d.counts.total} href="/admin/tenants" /><Stat label={t("Active (paying)")} value={d.counts.active} tone="good" /><Stat label={t("On trial")} value={d.counts.trial} tone="warn" /><Stat label={t("Suspended / cancelled")} value={d.counts.suspended} />
        <Stat label={t("Users")} value={d.counts.users} /><Stat label={t("Monthly recurring revenue")} value={d.mrr.length ? d.mrr.map((m) => `${m.v.toFixed(2)} ${m.currency}`).join(" · ") : "—"} hint={t("from configured plan prices of active subscribers")} /><Stat label={t("Open support tickets")} value={d.tickets.n} href="/admin/support" tone={d.tickets.n ? "warn" : undefined} /></Grid>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Newest subscribers")} pad={false}><DataTable rowHref={(r) => `/admin/tenants/${r.id}`} rows={d.recent} cols={[{ key: "n", label: "Company", render: (r) => r.name }, { key: "p", label: "Plan", render: (r) => r.plan }, { key: "s", label: "Status", render: (r) => <StatusBadge value={r.status} /> }, { key: "c", label: "Joined", render: (r) => fmtDate(r.created_at) }]} /></Card>
        <Card title={t("Trials ending within 7 days")} pad={false}><DataTable rowHref={(r) => `/admin/tenants/${r.id}`} rows={d.ending} empty="No trials ending soon." cols={[{ key: "n", label: "Company", render: (r) => r.name }, { key: "e", label: "Trial ends", render: (r) => fmtDate(r.trial_ends_at) }]} /></Card>
      </div>
      <p className="mt-4 text-xs text-slate-500"><Link href="/admin/stats" className="underline">{t("Usage statistics")}</Link></p>
    </>
  );
}
