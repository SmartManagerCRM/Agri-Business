import { and, desc, eq, sql } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, DataTable, StatusBadge } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { loadOptions } from "@/lib/entities";
import { inventoryBalances, products, purchaseLots, suppliers } from "@/db/schema";
import { fmtDate, fmtKg, fmtMoney, daysBetween } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function LotsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("purchases"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const { rows, opts } = await tenantRun(s, async (tx, ctx) => {
    const conds = [eq(purchaseLots.tenantId, ctx.tenantId)];
    if (sp.productId) conds.push(eq(purchaseLots.productId, sp.productId));
    if (sp.supplierId) conds.push(eq(purchaseLots.supplierId, sp.supplierId));
    if (sp.status) conds.push(eq(purchaseLots.status, sp.status as "received"));
    const rows = await tx.select({ l: purchaseLots, product: products.name, supplier: suppliers.name, stock: sql<number>`coalesce((select sum(qty_kg) from ${inventoryBalances} b where b.lot_id = ${purchaseLots.id}),0)::float` })
      .from(purchaseLots).innerJoin(products, eq(products.id, purchaseLots.productId)).innerJoin(suppliers, eq(suppliers.id, purchaseLots.supplierId)).where(and(...conds)).orderBy(desc(purchaseLots.createdAt)).limit(500);
    const rowsF = sp.older ? rows.filter((r) => r.l.receivedAt && daysBetween(r.l.receivedAt) > Number(sp.older) && r.stock > 0) : rows;
    return { rows: rowsF, opts: { products: await loadOptions(tx, ctx, "products"), suppliers: await loadOptions(tx, ctx, "suppliers") } };
  });
  return (
    <>
      <PageHeader title="Purchase lots" subtitle={t("Every purchase creates an independently traceable lot.")} />
      <FilterBar values={sp} filters={[{ name: "productId", label: "Product", options: opts.products }, { name: "supplierId", label: "Supplier", options: opts.suppliers }, { name: "status", label: "Status", options: ["pending_reception", "received", "closed", "cancelled"] }, { name: "older", label: "In stock longer than (days)", type: "text" }]} />
      <Card pad={false}><DataTable rowHref={(r) => `/app/lots/${r.l.id}`} rows={rows} cols={[
        { key: "lot", label: "Lot", render: (r) => r.l.lotNo }, { key: "p", label: "Product", render: (r) => r.product }, { key: "s", label: "Supplier", render: (r) => r.supplier },
        { key: "rec", label: "Received", render: (r) => fmtDate(r.l.receivedAt) }, { key: "age", label: "Age (d)", align: "end", render: (r) => (r.l.receivedAt && r.stock > 0 ? daysBetween(r.l.receivedAt) : "—") },
        { key: "acc", label: "Accepted", align: "end", render: (r) => fmtKg(r.l.acceptedKg) }, { key: "stock", label: "In stock", align: "end", render: (r) => fmtKg(r.stock) },
        { key: "cost", label: "Cost / kg", align: "end", render: (r) => (r.l.acceptedKg > 0 ? fmtMoney(r.l.costPerKgBase, base) : "—") }, { key: "dl", label: "Deadline", render: (r) => fmtDate(r.l.storageDeadline) }, { key: "st", label: "Status", render: (r) => <StatusBadge value={r.l.status} /> },
      ]} /></Card>
    </>
  );
}
