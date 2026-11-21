import { desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Alert } from "@/components/ui";
import { auditLogs } from "@/db/schema";
import { fmtDateTime } from "@/lib/money";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
export default async function AuditPage() {
  const s = await requireModule("settings");
  if (!can(s, "audit.view")) redirect("/app");
  const rows = await tenantRun(s, (tx, ctx) => tx.select().from(auditLogs).where(eq(auditLogs.tenantId, ctx.tenantId)).orderBy(desc(auditLogs.id)).limit(300));
  return (
    <>
      <PageHeader title="Audit log" back={{ href: "/app/settings", label: "Company settings" }} subtitle="Append-only record of who changed what." />
      <Card pad={false}><DataTable rows={rows} cols={[{ key: "d", label: "Time", render: (r) => fmtDateTime(r.createdAt) }, { key: "u", label: "User", render: (r) => r.userName }, { key: "a", label: "Action", render: (r) => r.action }, { key: "e", label: "Entity", render: (r) => r.entity }, { key: "i", label: "ID", className: "font-mono text-xs", render: (r) => r.entityId?.slice(0, 8) }, { key: "c", label: "Details", className: "max-w-md truncate text-xs text-slate-500", render: (r) => (r.after ? JSON.stringify(r.after).slice(0, 140) : "") }]} /></Card>
      <div className="mt-3"><Alert tone="info">Showing the latest 300 entries.</Alert></div>
    </>
  );
}
