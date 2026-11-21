import { sql } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, DataTable, StatusBadge } from "@/components/ui";
import { fmtDate } from "@/lib/money";

export default async function Tenants() {
  await requireSuperAdmin();
  const rows = await withBypass(async (tx) => (await tx.execute(sql`select t.id, t.name, t.status, coalesce(p.name,'—') as plan, t.trial_ends_at, t.created_at, t.base_currency, (select count(*)::int from users u where u.tenant_id = t.id) as users, (select max(last_login_at) from users u where u.tenant_id = t.id) as last_login from tenants t left join plans p on p.id = t.plan_id order by t.created_at desc`)).rows as { id: string; name: string; status: string; plan: string; trial_ends_at: string | null; created_at: string; base_currency: string; users: number; last_login: string | null }[]);
  return (<><PageHeader title="Subscribers" /><Card pad={false}><DataTable rowHref={(r) => `/admin/tenants/${r.id}`} rows={rows} cols={[{ key: "n", label: "Company", render: (r) => r.name }, { key: "p", label: "Plan", render: (r) => r.plan }, { key: "s", label: "Status", render: (r) => <StatusBadge value={r.status} /> }, { key: "t", label: "Trial ends", render: (r) => fmtDate(r.trial_ends_at) }, { key: "u", label: "Users", align: "end", render: (r) => r.users }, { key: "l", label: "Last sign-in", render: (r) => fmtDate(r.last_login) }, { key: "c", label: "Joined", render: (r) => fmtDate(r.created_at) }]} /></Card></>);
}
