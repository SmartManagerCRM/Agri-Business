import { desc, eq, sql } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, Grid, Stat } from "@/components/ui";
import { processingOperations, products } from "@/db/schema";
import { fmtDate, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function ProcessingPage() {
  const s = await requireModule("processing"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const rows = await tenantRun(s, async (tx, ctx) => {
    const ops = await tx.select({ o: processingOperations, product: products.name }).from(processingOperations).innerJoin(products, eq(products.id, processingOperations.productId)).where(eq(processingOperations.tenantId, ctx.tenantId)).orderBy(desc(processingOperations.processedAt), desc(processingOperations.createdAt)).limit(200);
    const lots = await tx.execute(sql`select operation_id as "id", string_agg(distinct l.lot_no, ', ') as lots from processing_lines pl join purchase_lots l on l.id = pl.lot_id where pl.tenant_id = ${ctx.tenantId} and pl.direction = 'input' group by operation_id`);
    const m = new Map((lots.rows as { id: string; lots: string }[]).map((x) => [x.id, x.lots]));
    return ops.map((x) => ({ ...x, lots: m.get(x.o.id) ?? "" }));
  });
  const inK = rows.reduce((a, r) => a + r.o.inputKg, 0), loss = rows.reduce((a, r) => a + r.o.lossKg + r.o.damagedKg, 0);
  return (
    <>
      <PageHeader title="Sorting & processing" subtitle={t("Retrieve stock, sort and grade it, record losses — lot traceability is preserved automatically.")} actions={can(s, "processing.manage") ? <LinkButton href="/app/processing/new">+ {t("New processing operation")}</LinkButton> : undefined} />
      <Grid cols={3} className="mb-4"><Stat label={t("Operations")} value={rows.length} /><Stat label={t("Total processed")} value={fmtKg(inK)} /><Stat label={t("Sorting loss rate")} value={inK ? `${((loss / inK) * 100).toFixed(1)}%` : "—"} tone={inK && loss / inK > 0.08 ? "warn" : undefined} /></Grid>
      <Card pad={false}><DataTable rows={rows} cols={[{ key: "r", label: "Reference", render: (r) => r.o.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.o.processedAt) }, { key: "p", label: "Product", render: (r) => r.product }, { key: "l", label: "Source lots", render: (r) => r.lots },
        { key: "i", label: "Input", align: "end", render: (r) => fmtKg(r.o.inputKg) }, { key: "o", label: "Output", align: "end", render: (r) => fmtKg(r.o.outputKg) }, { key: "x", label: "Loss + damaged", align: "end", render: (r) => fmtKg(r.o.lossKg + r.o.damagedKg) }, { key: "e", label: "Expenses", align: "end", render: (r) => fmtMoney(r.o.expenseBase, base) }, { key: "emp", label: "Employees", render: (r) => r.o.employees }]} /></Card>
    </>
  );
}
