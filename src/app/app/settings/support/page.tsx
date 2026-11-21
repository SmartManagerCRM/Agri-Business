import { desc, eq } from "drizzle-orm";
import { requireSession, tenantRun } from "@/lib/auth";
import { PageHeader, Card, DataTable, StatusBadge } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { supportTickets } from "@/db/schema";
import { createTicketAction } from "@/app/actions/settings";
import { fmtDateTime } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function SupportPage() {
  const s = await requireSession(); const t = await getT();
  const rows = await tenantRun(s, (tx, ctx) => tx.select().from(supportTickets).where(eq(supportTickets.tenantId, ctx.tenantId)).orderBy(desc(supportTickets.createdAt)));
  return (
    <>
      <PageHeader title="Support" back={{ href: "/app/settings", label: "Company settings" }} />
      <Card title={t("New support request")} className="mb-4"><ActionForm action={createTicketAction} submit="Send" resetOnSuccess><FormGrid><Field label="Subject" name="subject" required /><Field label="Priority" name="priority" type="select" required defaultValue="normal" options={["low", "normal", "high"]} /><Field label="Describe your request" name="body" type="textarea" required span={2} /></FormGrid></ActionForm></Card>
      <Card title={t("Your requests")} pad={false}><DataTable rows={rows} cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.createdAt) }, { key: "s", label: "Subject", render: (r) => r.subject }, { key: "st", label: "Status", render: (r) => <StatusBadge value={r.status} /> }, { key: "r", label: "Response", render: (r) => r.response }]} /></Card>
    </>
  );
}
