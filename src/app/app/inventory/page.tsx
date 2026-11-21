import Link from "next/link";
import { and, desc, eq, gte, lte } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, Badge, Alert } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { StockActions } from "@/components/StockActions";
import { coldRooms, crates, grades, inventoryTransactions, products, purchaseLots } from "@/db/schema";
import { loadBalances } from "@/lib/placements";
import { loadOptions } from "@/lib/entities";
import { stockByProduct } from "@/services/analytics";
import { daysBetween, fmtDateTime, fmtKg, fmtMoney, fmtTons } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
const TYPES = ["reception", "storage_in", "transfer", "withdrawal", "processing_in", "processing_out", "packaging_in", "packaging_out", "sale_dispatch", "loss", "damage", "adjustment"];

export default async function InventoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("inventory"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const view = sp.view === "movements" ? "movements" : "stock";
  const d = await tenantRun(s, async (tx, ctx) => {
    const bal = await loadBalances(tx, ctx, { productId: sp.productId });
    const lots = new Map((await tx.select({ id: purchaseLots.id, at: purchaseLots.receivedAt, dl: purchaseLots.storageDeadline }).from(purchaseLots).where(eq(purchaseLots.tenantId, ctx.tenantId))).map((l) => [l.id, l]));
    const byProduct = await stockByProduct(tx, ctx, { productId: sp.productId });
    let mv: { t: typeof inventoryTransactions.$inferSelect; lot: string; product: string; room: string | null; grade: string | null; crate: string | null }[] = [];
    if (view === "movements") {
      const conds = [eq(inventoryTransactions.tenantId, ctx.tenantId)];
      if (sp.type) conds.push(eq(inventoryTransactions.type, sp.type));
      if (sp.productId) conds.push(eq(inventoryTransactions.productId, sp.productId));
      if (sp.from) conds.push(gte(inventoryTransactions.createdAt, new Date(sp.from)));
      if (sp.to) conds.push(lte(inventoryTransactions.createdAt, new Date(sp.to + "T23:59:59Z")));
      mv = await tx.select({ t: inventoryTransactions, lot: purchaseLots.lotNo, product: products.name, room: coldRooms.name, grade: grades.name, crate: crates.code }).from(inventoryTransactions)
        .innerJoin(purchaseLots, eq(purchaseLots.id, inventoryTransactions.lotId)).innerJoin(products, eq(products.id, inventoryTransactions.productId)).leftJoin(coldRooms, eq(coldRooms.id, inventoryTransactions.coldRoomId)).leftJoin(grades, eq(grades.id, inventoryTransactions.gradeId)).leftJoin(crates, eq(crates.id, inventoryTransactions.crateId))
        .where(and(...conds)).orderBy(desc(inventoryTransactions.id)).limit(300);
    }
    return { bal, lots, byProduct, mv, products: await loadOptions(tx, ctx, "products") };
  });
  const totKg = d.bal.reduce((a, b) => a + b.qtyKg, 0), totVal = d.bal.reduce((a, b) => a + b.value, 0);
  const finished = d.bal.filter((b) => b.kind === "finished");
  return (
    <>
      <PageHeader title="Inventory" subtitle={`${t("Allocation strategy")}: ${s.tenant!.allocationStrategy} (${s.tenant!.allocationStrategy === "FIFO" ? t("oldest stock first") : t("earliest storage deadline first")})`} actions={<><Link href="/app/inventory" className={view === "stock" ? "btn-primary" : "btn-ghost"}>{t("Stock")}</Link><Link href="/app/inventory?view=movements" className={view === "movements" ? "btn-primary" : "btn-ghost"}>{t("Movements (ledger)")}</Link></>} />
      <Grid cols={4} className="mb-4"><Stat label={t("Total stock")} value={fmtKg(totKg)} hint={fmtTons(totKg)} /><Stat label={t("Value at cost")} value={fmtMoney(totVal, base)} /><Stat label={t("Finished goods")} value={`${finished.reduce((a, b) => a + b.units, 0)} ${t("units")}`} hint={fmtKg(finished.reduce((a, b) => a + b.qtyKg, 0))} /><Stat label={t("Products in stock")} value={d.byProduct.length} /></Grid>
      <FilterBar values={sp} filters={[{ name: "productId", label: "Product", options: d.products }, ...(view === "movements" ? [{ name: "type", label: "Movement type", options: TYPES }, { name: "from", label: "From", type: "date" as const }, { name: "to", label: "To", type: "date" as const }] : [])]} extra={<input type="hidden" name="view" value={view} />} />
      {view === "stock" ? (<>
        <Card title={t("Stock by product")} pad={false} className="mb-4"><DataTable rows={d.byProduct} cols={[{ key: "n", label: "Product", render: (r) => r.name }, { key: "l", label: "Lots", align: "end", render: (r) => r.lots }, { key: "k", label: "Quantity", align: "end", render: (r) => `${fmtKg(r.kg)} (${fmtTons(r.kg)})` }, { key: "v", label: "Value at cost", align: "end", render: (r) => fmtMoney(r.value, base) }]} /></Card>
        <Card title={t("Detailed stock — traceable by lot, grade, location and crate")} pad={false}>
          <DataTable rows={d.bal} empty="The warehouse is empty." cols={[
            { key: "lot", label: "Lot", render: (b) => <Link className="font-medium text-brand-700 hover:underline" href={`/app/lots/${b.lotId}`}>{b.lotNo}</Link> }, { key: "p", label: "Product", render: (b) => b.product }, { key: "g", label: "Grade", render: (b) => b.grade ?? "—" },
            { key: "k", label: "Type", render: (b) => (b.kind === "finished" ? <Badge tone="blue">{t("finished")}</Badge> : t("raw")) }, { key: "r", label: "Location", render: (b) => b.room ?? t("Receiving area") }, { key: "c", label: "Crate", render: (b) => b.crateCode ?? "—" },
            { key: "age", label: "Age (d)", align: "end", render: (b) => { const at = d.lots.get(b.lotId)?.at; return at ? daysBetween(at) : "—"; } },
            { key: "q", label: "Quantity", align: "end", render: (b) => (b.kind === "finished" ? `${b.units} u · ${fmtKg(b.qtyKg)}` : fmtKg(b.qtyKg)) }, { key: "v", label: "Value", align: "end", render: (b) => fmtMoney(b.value, base) }]} />
        </Card>
        <div className="mt-4"><StockActions s={s} /></div>
      </>) : (
        <Card title={t("Stock ledger (append-only — entries can never be edited or deleted)")} pad={false}>
          {d.mv.length === 300 && <div className="p-3"><Alert tone="info">{t("Showing the latest 300 movements. Use filters to narrow down.")}</Alert></div>}
          <DataTable rows={d.mv} cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.t.createdAt) }, { key: "t", label: "Type", render: (r) => t(r.t.type.replaceAll("_", " ")) }, { key: "lot", label: "Lot", render: (r) => r.lot }, { key: "p", label: "Product", render: (r) => r.product }, { key: "g", label: "Grade", render: (r) => r.grade ?? "—" }, { key: "l", label: "Location", render: (r) => `${r.room ?? t("Receiving area")}${r.crate ? " · " + r.crate : ""}` },
            { key: "q", label: "Qty (kg)", align: "end", render: (r) => <span className={r.t.qtyKg < 0 ? "text-red-600" : "text-brand-700"}>{r.t.qtyKg > 0 ? "+" : ""}{r.t.qtyKg}</span> }, { key: "v", label: "Value", align: "end", render: (r) => fmtMoney(r.t.valueBase, base) }, { key: "r", label: "Reason / ref", render: (r) => r.t.reason ?? r.t.refType }]} />
        </Card>
      )}
    </>
  );
}
