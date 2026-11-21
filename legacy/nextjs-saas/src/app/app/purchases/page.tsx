import { and, desc, eq, gte, lte } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, StatusBadge, Stat, Grid } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { loadOptions } from "@/lib/entities";
import { purchases, suppliers, products, purchaseLots } from "@/db/schema";
import { fmtDate, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function PurchasesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("purchases"); const t = await getT();
  const base = s.tenant!.baseCurrency;
  const { rows, opts } = await tenantRun(s, async (tx, ctx) => {
    const conds = [eq(purchases.tenantId, ctx.tenantId)];
    if (sp.supplierId) conds.push(eq(purchases.supplierId, sp.supplierId));
    if (sp.productId) conds.push(eq(purchases.productId, sp.productId));
    if (sp.status) conds.push(eq(purchases.paymentStatus, sp.status as "paid"));
    if (sp.from) conds.push(gte(purchases.purchaseDate, sp.from));
    if (sp.to) conds.push(lte(purchases.purchaseDate, sp.to));
    const rows = await tx.select({ p: purchases, supplier: suppliers.name, product: products.name, lot: purchaseLots.lotNo, lotId: purchaseLots.id, lotStatus: purchaseLots.status })
      .from(purchases).innerJoin(suppliers, eq(suppliers.id, purchases.supplierId)).innerJoin(products, eq(products.id, purchases.productId)).innerJoin(purchaseLots, eq(purchaseLots.purchaseId, purchases.id))
      .where(and(...conds)).orderBy(desc(purchases.purchaseDate), desc(purchases.createdAt)).limit(500);
    return { rows, opts: { suppliers: await loadOptions(tx, ctx, "suppliers"), products: await loadOptions(tx, ctx, "products") } };
  });
  const live = rows.filter((r) => r.p.status !== "cancelled");
  const total = live.reduce((a, r) => a + r.p.totalAmountBase, 0), out = live.reduce((a, r) => a + r.p.totalAmountBase - r.p.paidBase, 0), kg = live.reduce((a, r) => a + r.p.quantityKg, 0);
  return (
    <>
      <PageHeader title="Purchases" actions={can(s, "purchases.manage") ? <LinkButton href="/app/purchases/new">+ {t("New purchase")}</LinkButton> : undefined} />
      <Grid cols={3} className="mb-4"><Stat label={t("Total purchased")} value={fmtMoney(total, base)} hint={fmtKg(kg)} /><Stat label={t("Outstanding to suppliers")} value={fmtMoney(out, base)} tone={out > 0 ? "warn" : undefined} /><Stat label={t("Purchases")} value={live.length} /></Grid>
      <FilterBar values={sp} filters={[{ name: "supplierId", label: "Supplier", options: opts.suppliers }, { name: "productId", label: "Product", options: opts.products }, { name: "status", label: "Payment", options: ["unpaid", "partial", "paid"] }, { name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }]} />
      <Card pad={false}><DataTable rowHref={(r) => `/app/purchases/${r.p.id}`} rows={rows} cols={[
        { key: "ref", label: "Reference", render: (r) => r.p.reference }, { key: "lot", label: "Lot", render: (r) => r.lot }, { key: "date", label: "Date", render: (r) => fmtDate(r.p.purchaseDate) },
        { key: "supplier", label: "Supplier", render: (r) => r.supplier }, { key: "product", label: "Product", render: (r) => r.product },
        { key: "qty", label: "Quantity", align: "end", render: (r) => fmtKg(r.p.quantityKg) }, { key: "total", label: "Total", align: "end", render: (r) => fmtMoney(r.p.totalAmount, r.p.currency) },
        { key: "recv", label: "Reception", render: (r) => <StatusBadge value={r.p.status === "cancelled" ? "cancelled" : r.lotStatus} /> }, { key: "pay", label: "Payment", render: (r) => <StatusBadge value={r.p.paymentStatus} /> },
      ]} /></Card>
    </>
  );
}
