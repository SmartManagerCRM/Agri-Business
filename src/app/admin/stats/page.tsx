import { sql } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, DataTable } from "@/components/ui";
import { MultiChart } from "@/components/Charts";

export const dynamic = "force-dynamic";
export default async function StatsPage() {
  await requireSuperAdmin();
  const d = await withBypass(async (tx) => {
    const q = async <T,>(s: ReturnType<typeof sql>) => (await tx.execute(s)).rows as T[];
    return {
      usage: await q<{ id: string; name: string; users: number; purchases: number; sales: number; movements: number; crates: number; last: string | null }>(sql`select t.id, t.name, (select count(*)::int from users where tenant_id = t.id) as users, (select count(*)::int from purchases where tenant_id = t.id) as purchases, (select count(*)::int from sales_orders where tenant_id = t.id) as sales, (select count(*)::int from inventory_transactions where tenant_id = t.id) as movements, (select count(*)::int from crates where tenant_id = t.id) as crates, (select max(created_at)::text from audit_logs where tenant_id = t.id) as last from tenants t order by movements desc`),
      growth: await q<{ month: string; subscribers: number }>(sql`select to_char(date_trunc('month', created_at),'YYYY-MM') as month, count(*)::int as subscribers from tenants group by 1 order by 1`),
    };
  });
  return (<><PageHeader title="Usage statistics" /><Card title="New subscribers per month" className="mb-4"><MultiChart data={d.growth} x="month" series={[{ key: "subscribers", label: "Subscribers" }]} height={220} /></Card><Card title="Usage per subscriber" pad={false}><DataTable rows={d.usage} cols={[{ key: "n", label: "Company", render: (r) => r.name }, { key: "u", label: "Users", align: "end", render: (r) => r.users }, { key: "p", label: "Purchases", align: "end", render: (r) => r.purchases }, { key: "s", label: "Sales", align: "end", render: (r) => r.sales }, { key: "m", label: "Stock movements", align: "end", render: (r) => r.movements }, { key: "c", label: "Crates", align: "end", render: (r) => r.crates }, { key: "l", label: "Last activity", render: (r) => r.last?.slice(0, 16) }]} /></Card></>);
}
