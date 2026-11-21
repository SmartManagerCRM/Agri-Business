import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, Badge, STATUS_TONE } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { notifications } from "@/db/schema";
import { throttledAlerts } from "@/services/alerts";
import { markReadAction, refreshAlertsAction } from "@/app/actions/notifications";
import { fmtDateTime } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function NotificationsPage() {
  const s = await requireModule("notifications"); const t = await getT();
  const rows = await tenantRun(s, async (tx, ctx) => { await throttledAlerts(tx, ctx, 2); return tx.select().from(notifications).where(eq(notifications.tenantId, ctx.tenantId)).orderBy(desc(notifications.createdAt)).limit(200); });
  return (
    <>
      <PageHeader title="Notifications" subtitle={t("Alerts are generated from your live data. E-mail and WhatsApp delivery can be connected later.")} actions={<><ActionForm action={refreshAlertsAction} submit="Check now" compact /><ActionForm action={markReadAction} submit="Mark all as read" compact /></>} />
      <Card pad={false}>
        {rows.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">{t("No notifications. Everything looks fine.")}</p> : (
          <ul className="divide-y divide-slate-100">{rows.map((n) => (
            <li key={n.id} className={`flex items-start gap-3 px-4 py-3 ${n.readAt ? "opacity-60" : ""}`}>
              <Badge tone={STATUS_TONE[n.severity]}>{t(n.severity)}</Badge>
              <div className="min-w-0 flex-1"><div className="text-sm font-medium">{n.link ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</div>{n.body && <div className="text-xs text-slate-500">{n.body}</div>}<div className="text-[11px] text-slate-400">{fmtDateTime(n.createdAt)} · {t(n.type.replaceAll("_", " "))}</div></div>
              {!n.readAt && <ActionForm action={markReadAction} submit="Read" compact><input type="hidden" name="id" value={n.id} /></ActionForm>}
            </li>))}</ul>)}
      </Card>
    </>
  );
}
