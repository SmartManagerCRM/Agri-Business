import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, Grid, Stat } from "@/components/ui";
import { grades, packagingFormats, packagingOperations, products } from "@/db/schema";
import { loadBalances } from "@/lib/placements";
import { fmtDate, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function PackagingPage() {
  const s = await requireModule("packaging"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => ({
    ops: await tx.select({ o: packagingOperations, product: products.name, grade: grades.name, fmt: packagingFormats.name }).from(packagingOperations).innerJoin(products, eq(products.id, packagingOperations.productId)).leftJoin(grades, eq(grades.id, packagingOperations.gradeId)).innerJoin(packagingFormats, eq(packagingFormats.id, packagingOperations.formatId)).where(eq(packagingOperations.tenantId, ctx.tenantId)).orderBy(desc(packagingOperations.packagedAt), desc(packagingOperations.createdAt)).limit(200),
    fin: (await loadBalances(tx, ctx)).filter((b) => b.kind === "finished"),
  }));
  return (
    <>
      <PageHeader title="Packaging" subtitle={t("Packaging converts graded stock into finished goods with their own inventory and cost.")} actions={can(s, "packaging.manage") ? <><LinkButton href="/app/packaging/new">+ {t("New packaging operation")}</LinkButton><LinkButton href="/app/data/packaging-materials" variant="ghost">{t("Materials")}</LinkButton><LinkButton href="/app/data/packaging-formats" variant="ghost">{t("Formats")}</LinkButton></> : undefined} />
      <Grid cols={3} className="mb-4"><Stat label={t("Finished goods in stock")} value={`${d.fin.reduce((a, b) => a + b.units, 0)} ${t("units")}`} hint={fmtKg(d.fin.reduce((a, b) => a + b.qtyKg, 0))} /><Stat label={t("Finished goods value")} value={fmtMoney(d.fin.reduce((a, b) => a + b.value, 0), base)} /><Stat label={t("Operations")} value={d.ops.length} /></Grid>
      <Card title={t("Finished-goods inventory")} pad={false} className="mb-4"><DataTable rows={d.fin} empty="No finished goods yet." cols={[{ key: "l", label: "Lot", render: (b) => <Link className="text-brand-700 hover:underline" href={`/app/lots/${b.lotId}`}>{b.lotNo}</Link> }, { key: "p", label: "Product", render: (b) => b.product }, { key: "g", label: "Grade", render: (b) => b.grade ?? "—" }, { key: "r", label: "Location", render: (b) => b.room ?? t("Receiving area") }, { key: "u", label: "Units", align: "end", render: (b) => b.units }, { key: "k", label: "Weight", align: "end", render: (b) => fmtKg(b.qtyKg) }, { key: "c", label: "Cost / unit", align: "end", render: (b) => fmtMoney(b.units ? b.value / b.units : 0, base) }]} /></Card>
      <Card title={t("Packaging operations")} pad={false}><DataTable rows={d.ops} cols={[{ key: "r", label: "Reference", render: (r) => r.o.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.o.packagedAt) }, { key: "p", label: "Product", render: (r) => `${r.product}${r.grade ? " · " + r.grade : ""}` }, { key: "f", label: "Format", render: (r) => `${r.o.units} × ${r.fmt}` }, { key: "i", label: "Input", align: "end", render: (r) => fmtKg(r.o.inputKg) },
        { key: "m", label: "Packaging + labor + processing", align: "end", render: (r) => fmtMoney(r.o.materialCostBase + r.o.laborCostBase + r.o.processingCostBase, base) }, { key: "t", label: "Total cost", align: "end", render: (r) => fmtMoney(r.o.totalCostBase, base) }, { key: "kg", label: "Cost / kg", align: "end", render: (r) => fmtMoney(r.o.costPerKgBase, base) }, { key: "u", label: "Cost / unit", align: "end", render: (r) => fmtMoney(r.o.costPerUnitBase, base) }]} /></Card>
    </>
  );
}
