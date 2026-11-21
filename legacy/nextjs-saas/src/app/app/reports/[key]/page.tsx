import { notFound } from "next/navigation";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { REPORTS, buildReport } from "@/lib/reports";
import { PageHeader, Card } from "@/components/ui";
import { FilterBar, type FilterDef } from "@/components/FilterBar";
import { PrintButton } from "@/components/PrintButton";
import { loadOptions } from "@/lib/entities";
import { fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import { DocShell } from "@/components/DocShell";

export const dynamic = "force-dynamic";
export default async function ReportPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { key } = await params; const sp = await searchParams;
  const def = REPORTS.find((r) => r.key === key); if (!def) notFound();
  const s = await requireModule("reports");
  if (!can(s, `${def.module}.view`)) notFound();
  const t = await getT();
  const { rep, opts } = await tenantRun(s, async (tx, ctx) => ({ rep: await buildReport(tx, ctx, key, sp), opts: { productId: await loadOptions(tx, ctx, "products"), supplierId: await loadOptions(tx, ctx, "suppliers"), customerId: await loadOptions(tx, ctx, "customers") } }));
  if (!rep) notFound();
  const filters: FilterDef[] = def.filters.map((f) => (f === "from" || f === "to" ? { name: f, label: f === "from" ? "From" : "To", type: "date" as const } : { name: f, label: f === "productId" ? "Product" : f === "supplierId" ? "Supplier" : "Customer", options: opts[f] }));
  const qs = new URLSearchParams(Object.entries(sp).filter(([, v]) => v) as [string, string][]).toString();
  const fmt = (v: unknown, type: string) => { if (v === null || v === undefined || v === "") return "—"; if (typeof v !== "number") return t(String(v)); return type === "money" ? fmtMoney(v, rep.currency) : type === "kg" ? fmtKg(v) : type === "pct" ? `${v.toFixed(1)}%` : v.toLocaleString("en-US", { maximumFractionDigits: 3 }); };
  return (
    <>
      <PageHeader title={def.title} back={{ href: "/app/reports", label: "Reports" }} actions={<><a className="btn-ghost" href={`/api/reports/${key}?format=pdf&${qs}`}>PDF</a><a className="btn-ghost" href={`/api/reports/${key}?format=xlsx&${qs}`}>Excel</a><a className="btn-ghost" href={`/api/reports/${key}?format=csv&${qs}`}>CSV</a><PrintButton /></>} />
      {filters.length > 0 && <FilterBar values={sp} filters={filters} />}
      <DocShell tenant={s.tenant!} title={t(rep.title).toUpperCase()} reference={new Date().toISOString().slice(0, 10)} date={`${t("Currency")}: ${rep.currency}${sp.from || sp.to ? ` · ${sp.from ?? "…"} → ${sp.to ?? "…"}` : ""}`}>
        {rep.subtitle && <p className="mb-3 text-xs text-slate-600">{t(rep.subtitle)}</p>}
        <div className="overflow-x-auto"><table className="w-full border-collapse text-xs">
          <thead><tr>{rep.columns.map((c) => <th key={c.key} className={`border-b-2 border-slate-800 px-2 py-1.5 ${c.type === "text" || c.type === "date" ? "text-start" : "text-end"}`}>{t(c.label)}</th>)}</tr></thead>
          <tbody>{rep.rows.map((r, i) => <tr key={i} className="border-b">{rep.columns.map((c) => <td key={c.key} className={`px-2 py-1 ${c.type === "text" || c.type === "date" ? "" : "text-end tabular-nums"}`}>{fmt(r[c.key], c.type)}</td>)}</tr>)}
            {rep.rows.length === 0 && <tr><td colSpan={rep.columns.length} className="py-6 text-center text-slate-500">{t("No data for this selection.")}</td></tr>}</tbody>
          {rep.totals && <tfoot><tr className="border-t-2 border-slate-800 font-bold">{rep.columns.map((c, i) => <td key={c.key} className={`px-2 py-1.5 ${i === 0 ? "" : "text-end tabular-nums"}`}>{i === 0 ? t("TOTAL") : rep.totals![c.key] !== undefined ? fmt(rep.totals![c.key], c.type) : ""}</td>)}</tr></tfoot>}
        </table></div>
      </DocShell>
      <Card className="no-print mt-4" pad><p className="text-xs text-slate-500">{t("PDF export contains Latin text only; for Arabic content use Print → Save as PDF from this page.")}</p></Card>
    </>
  );
}
