import { desc, eq } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, StatusBadge } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { supportTickets, tenants } from "@/db/schema";
import { respondTicketAction } from "@/app/actions/admin";
import { fmtDateTime } from "@/lib/money";

export const dynamic = "force-dynamic";
export default async function SupportAdmin() {
  await requireSuperAdmin();
  const rows = await withBypass((tx) => tx.select({ t: supportTickets, tenant: tenants.name }).from(supportTickets).innerJoin(tenants, eq(tenants.id, supportTickets.tenantId)).orderBy(desc(supportTickets.createdAt)).limit(100));
  return (<><PageHeader title="Support requests" /><div className="space-y-3">{rows.length === 0 && <Card><p className="text-sm text-slate-500">No requests.</p></Card>}{rows.map((r) => (
    <Card key={r.t.id} title={<span>{r.t.subject} <span className="text-xs font-normal text-slate-500">— {r.tenant} · {fmtDateTime(r.t.createdAt)}</span> <StatusBadge value={r.t.status} /></span>}>
      <p className="mb-3 whitespace-pre-wrap text-sm">{r.t.body}</p>
      <ActionForm action={respondTicketAction} submit="Update"><input type="hidden" name="ticketId" value={r.t.id} /><FormGrid><Field label="Status" name="status" type="select" required defaultValue={r.t.status} options={["open", "in_progress", "resolved", "closed"]} /><Field label="Response" name="response" type="textarea" defaultValue={r.t.response} /></FormGrid></ActionForm>
    </Card>))}</div></>);
}
