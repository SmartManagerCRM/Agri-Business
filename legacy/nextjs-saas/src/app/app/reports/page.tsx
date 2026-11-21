import Link from "next/link";
import { requireModule, can } from "@/lib/auth";
import { PageHeader, Card, Grid } from "@/components/ui";
import { REPORTS } from "@/lib/reports";
import { getT } from "@/lib/i18n/server";

export default async function ReportsIndex() {
  const s = await requireModule("reports"); const t = await getT();
  const list = REPORTS.filter((r) => can(s, `${r.module}.view`));
  return (
    <>
      <PageHeader title="Reports" subtitle={t("Printable reports with PDF, Excel and CSV export. Company branding is configured in Company settings.")} />
      <Grid cols={3}>{list.map((r) => (
        <Link key={r.key} href={`/app/reports/${r.key}`} className="card block p-4 transition hover:border-brand-400 hover:shadow"><div className="font-semibold text-brand-800">{t(r.title)}</div><p className="mt-1 text-sm text-slate-500">{t(r.description)}</p></Link>))}</Grid>
    </>
  );
}
