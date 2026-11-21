import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, StatusBadge } from "@/components/ui";
import { products, purchaseLots, qualityInspections, suppliers, purchases } from "@/db/schema";
import { fmtDate, fmtDateTime, fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function ReceptionPage() {
  const s = await requireModule("reception"); const t = await getT();
  const { pending, recent } = await tenantRun(s, async (tx, ctx) => {
    const base = tx.select({ l: purchaseLots, product: products.name, supplier: suppliers.name, date: purchases.purchaseDate }).from(purchaseLots).innerJoin(products, eq(products.id, purchaseLots.productId)).innerJoin(suppliers, eq(suppliers.id, purchaseLots.supplierId)).innerJoin(purchases, eq(purchases.id, purchaseLots.purchaseId));
    const pending = await base.where(and(eq(purchaseLots.tenantId, ctx.tenantId), eq(purchaseLots.status, "pending_reception"))).orderBy(asc(purchases.purchaseDate));
    const recent = await tx.select({ i: qualityInspections, lot: purchaseLots.lotNo, lotId: purchaseLots.id, product: products.name }).from(qualityInspections).innerJoin(purchaseLots, eq(purchaseLots.id, qualityInspections.lotId)).innerJoin(products, eq(products.id, purchaseLots.productId)).where(eq(qualityInspections.tenantId, ctx.tenantId)).orderBy(desc(qualityInspections.inspectedAt)).limit(15);
    return { pending, recent };
  });
  void inArray;
  return (
    <>
      <PageHeader title="Reception & quality control" subtitle={t("Goods waiting to be received and recent quality inspections.")} />
      <Card title={t("Awaiting reception")} pad={false}>
        <DataTable rows={pending} empty="No purchases are waiting for reception." cols={[
          { key: "lot", label: "Lot", render: (r) => r.l.lotNo }, { key: "date", label: "Purchased", render: (r) => fmtDate(r.date) }, { key: "supplier", label: "Supplier", render: (r) => r.supplier }, { key: "product", label: "Product", render: (r) => r.product },
          { key: "exp", label: "Expected", align: "end", render: (r) => fmtKg(r.l.grossKg) }, { key: "got", label: "Already received", align: "end", render: (r) => fmtKg(r.l.receivedKg) },
          { key: "a", label: "", render: (r) => can(s, "reception.manage") ? <LinkButton href={`/app/reception/${r.l.id}`} small variant="accent">{t("Receive")}</LinkButton> : null }]} />
      </Card>
      <Card title={t("Recent quality inspections")} className="mt-4" pad={false}>
        <DataTable rows={recent} cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.i.inspectedAt) }, { key: "lot", label: "Lot", render: (r) => r.lot }, { key: "p", label: "Product", render: (r) => r.product }, { key: "res", label: "Result", render: (r) => <StatusBadge value={r.i.result === "passed" ? "low" : r.i.result === "warning" ? "medium" : "high"} /> }, { key: "c", label: "Condition", render: (r) => r.i.condition }, { key: "n", label: "Notes", render: (r) => r.i.notes }]} />
      </Card>
    </>
  );
}
