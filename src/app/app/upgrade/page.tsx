import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui";
import { FEATURE_LABELS } from "@/lib/permissions";
import { getT } from "@/lib/i18n/server";

export default async function Upgrade({ searchParams }: { searchParams: Promise<{ feature?: string }> }) {
  const s = await requireSession(); const t = await getT(); const { feature } = await searchParams;
  return (<><PageHeader title="Upgrade required" /><Card><p className="text-sm">{t("This feature is not included in your current plan")} (<b>{s.plan?.name}</b>): <b>{t(FEATURE_LABELS[feature ?? ""] ?? feature ?? "")}</b>.</p><p className="mt-2 text-sm text-slate-600">{t("Open a support request to change your plan.")}</p><Link className="btn-primary mt-4" href="/app/settings/support">{t("Contact support")}</Link></Card></>);
}
