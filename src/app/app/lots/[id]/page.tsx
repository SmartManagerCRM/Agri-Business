import { notFound } from "next/navigation";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, KV, StatusBadge, Badge } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { Attachments } from "@/components/Attachments";
import { StockActions } from "@/components/StockActions";
import { coldRooms, crates, deliveries, deliveryLines, grades, inventoryTransactions, products, purchaseLots, purchases, qualityInspections, receptions, salesOrders, suppliers } from "@/db/schema";
import { fmtDate, fmtDateTime, fmtKg, fmtMoney, daysBetween } from "@/lib/money";
import { inspectionAction } from "@/app/actions/purchasing";
import { loadOptions } from "@/lib/entities";
import { loadBalances } from "@/lib/placements";
import { lotProfitability, marketPriceInfo } from "@/services/analytics";
import { getT } from "@/lib/i18n/server";

export default async function LotDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("purchases"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ l: purchaseLots, product: products, supplier: suppliers.name, purchase: purchases }).from(purchaseLots).innerJoin(products, eq(products.id, purchaseLots.productId)).innerJoin(suppliers, eq(suppliers.id, purchaseLots.supplierId)).innerJoin(purchases, eq(purchases.id, purchaseLots.purchaseId)).where(and(eq(purchaseLots.id, id), eq(purchaseLots.tenantId, ctx.tenantId)));
    if (!r) return null;
    const [prof] = await lotProfitability(tx, ctx).then((x) => x.filter((y) => y.lotId === id));
    const price = (await marketPriceInfo(tx, ctx)).get(r.product.id);
    return {
      ...r, prof, price, bal: await loadBalances(tx, ctx, { lotId: id }), grades: await loadOptions(tx, ctx, "grades"),
      recs: await tx.select().from(receptions).where(eq(receptions.lotId, id)).orderBy(desc(receptions.receivedAt)),
      insp: await tx.select().from(qualityInspections).where(eq(qualityInspections.lotId, id)).orderBy(desc(qualityInspections.inspectedAt)),
      ledger: await tx.select({ t: inventoryTransactions, room: coldRooms.name, grade: grades.name, crate: crates.code }).from(inventoryTransactions).leftJoin(coldRooms, eq(coldRooms.id, inventoryTransactions.coldRoomId)).leftJoin(grades, eq(grades.id, inventoryTransactions.gradeId)).leftJoin(crates, eq(crates.id, inventoryTransactions.crateId)).where(eq(inventoryTransactions.lotId, id)).orderBy(desc(inventoryTransactions.id)).limit(60),
      sold: await tx.select({ dl: deliveryLines, ref: deliveries.reference, date: deliveries.deliveryDate, order: salesOrders.reference }).from(deliveryLines).innerJoin(deliveries, eq(deliveries.id, deliveryLines.deliveryId)).innerJoin(salesOrders, eq(salesOrders.id, deliveries.orderId)).where(eq(deliveryLines.lotId, id)).orderBy(desc(deliveries.deliveryDate)),
    };
  });
  if (!d) notFound();
  const { l } = d; const stockKg = d.bal.reduce((a, b) => a + b.qtyKg, 0), stockVal = d.bal.reduce((a, b) => a + b.value, 0);
  const age = l.receivedAt && stockKg > 0 ? daysBetween(l.receivedAt) : null;
  const lossKg = d.ledger.filter((x) => ["loss", "damage"].includes(x.t.type)).reduce((a, x) => a - x.t.qtyKg, 0);
  return (
    <>
      <PageHeader title={l.lotNo} subtitle={`${d.product.name}${l.varietyName ? ` · ${l.varietyName}` : ""} · ${d.supplier}`} back={{ href: "/app/lots", label: "Purchase lots" }} actions={<>
        <Link href={`/app/purchases/${d.purchase.id}`} className="btn-ghost">{d.purchase.reference}</Link><StatusBadge value={l.status} /></>} />
      <Grid cols={4} className="mb-4">
        <Stat label={t("Total acquisition cost")} value={fmtMoney(l.totalCostBase, base)} hint={`${t("incl. expenses")} ${fmtMoney(l.expensesCostBase, base)}`} />
        <Stat label={t("Acquisition cost / kg")} value={l.acceptedKg > 0 ? fmtMoney(l.costPerKgBase, base) : "—"} />
        <Stat label={t("In stock now")} value={fmtKg(stockKg)} hint={`${t("value at cost")} ${fmtMoney(stockVal, base)}`} />
        <Stat label={t("Storage age")} value={age === null ? "—" : `${age} d`} hint={l.storageDeadline ? `${t("Deadline")} ${fmtDate(l.storageDeadline)}` : undefined} tone={l.storageDeadline && new Date(l.storageDeadline) < new Date() ? "bad" : undefined} />
      </Grid>
      {d.prof && (
        <Card title={t("Lot profitability")} className="mb-4">
          <Grid cols={4}>
            <Stat label={t("Storage cost accrued")} value={fmtMoney(d.prof.storageCost, base)} estimate />
            <Stat label={t("Revenue (delivered)")} value={fmtMoney(d.prof.revenue, base)} />
            <Stat label={t("COGS")} value={fmtMoney(d.prof.cogs, base)} />
            <Stat label={t("Realized profit")} value={fmtMoney(d.prof.realizedProfit, base)} tone={d.prof.realizedProfit >= 0 ? "good" : "bad"} />
            <Stat label={t("Losses (value)")} value={fmtMoney(d.prof.lossValue, base)} hint={lossKg ? fmtKg(lossKg) : undefined} />
            <Stat label={t("Market price (latest entered)")} value={d.price ? fmtMoney(d.price.priceKg, base) + "/kg" : t("none entered")} hint={d.price ? fmtDate(d.price.date) : undefined} />
            <Stat label={t("Potential profit on remaining stock")} value={d.prof.potentialProfit === null ? "—" : fmtMoney(d.prof.potentialProfit, base)} tone={d.prof.potentialProfit && d.prof.potentialProfit < 0 ? "bad" : "good"} estimate />
            <Stat label={t("Break-even price / kg")} value={stockKg > 0 ? fmtMoney((stockVal + d.prof.storageCost) / stockKg, base) : "—"} estimate />
          </Grid>
          <p className="mt-2 text-xs text-slate-500">{t("Confirmed figures come from deliveries and the ledger; items marked EST. are forecasts based on manually entered market prices and configured storage costs.")}</p>
        </Card>
      )}
      <Card title={t("Where is it? (current stock)")} pad={false}>
        <DataTable rows={d.bal} empty="No stock of this lot at the moment." cols={[
          { key: "k", label: "Type", render: (b) => (b.kind === "finished" ? <Badge tone="blue">{t("finished goods")}</Badge> : t("raw")) }, { key: "g", label: "Grade", render: (b) => b.grade ?? "—" },
          { key: "r", label: "Location", render: (b) => b.room ?? t("Receiving area") }, { key: "c", label: "Crate", render: (b) => (b.crateCode ? <Link className="text-brand-700 hover:underline" href={`/app/crates/${b.crateId}`}>{b.crateCode}</Link> : "—") },
          { key: "q", label: "Quantity", align: "end", render: (b) => (b.kind === "finished" ? `${b.units} units · ${fmtKg(b.qtyKg)}` : fmtKg(b.qtyKg)) }, { key: "v", label: "Value", align: "end", render: (b) => fmtMoney(b.value, base) }]} />
      </Card>
      <div className="mt-4"><StockActions s={s} lotId={id} /></div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t("Receptions")} pad={false}><DataTable rows={d.recs} empty="Not received yet." cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.receivedAt) }, { key: "r", label: "Received", align: "end", render: (r) => fmtKg(r.receivedKg) }, { key: "c", label: "Crates", align: "end", render: (r) => (r.crateCount ? `${r.crateCount} (${r.avgKgPerCrate} kg avg)` : "—") }, { key: "a", label: "Accepted", align: "end", render: (r) => fmtKg(r.acceptedKg) }, { key: "x", label: "Rejected / damaged", align: "end", render: (r) => `${r.rejectedKg} / ${r.damagedKg}` }]} /></Card>
        <Card title={t("Quality inspections")} pad={false}>
          <DataTable rows={d.insp} empty="No inspections." cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.inspectedAt) }, { key: "res", label: "Result", render: (r) => <StatusBadge value={r.result === "passed" ? "low" : r.result === "warning" ? "medium" : "high"} /> }, { key: "c", label: "Condition", render: (r) => r.condition }, { key: "n", label: "Notes", render: (r) => r.notes }]} />
          {can(s, "reception.manage") && l.receivedKg > 0 && (
            <div className="border-t border-[var(--line)] p-4"><ActionForm action={inspectionAction} submit="Record inspection" resetOnSuccess><input type="hidden" name="lotId" value={id} />
              <FormGrid><Field label="Result" name="result" type="select" required defaultValue="passed" options={["passed", "warning", "failed"]} /><Field label="Grade" name="gradeId" type="select" options={d.grades} /><Field label="Condition" name="condition" type="select" options={["excellent", "good", "fair", "poor"]} /><Field label="Notes" name="notes" /></FormGrid>
              <div className="mt-2"><input type="file" name="photos" multiple accept="image/*" capture="environment" className="input" /></div></ActionForm></div>)}
        </Card>
      </div>
      <Card title={t("Sales from this lot")} className="mt-4" pad={false}><DataTable rows={d.sold} empty="Nothing sold from this lot yet." cols={[{ key: "n", label: "Delivery note", render: (r) => r.ref }, { key: "o", label: "Order", render: (r) => r.order }, { key: "d", label: "Date", render: (r) => fmtDate(r.date) }, { key: "q", label: "Quantity", align: "end", render: (r) => (r.dl.units ? `${r.dl.units} units · ${fmtKg(r.dl.kg)}` : fmtKg(r.dl.kg)) }, { key: "c", label: "COGS", align: "end", render: (r) => fmtMoney(r.dl.cogsBase, base) }]} /></Card>
      <Card title={t("Stock movements (ledger)")} className="mt-4" pad={false}>
        <DataTable rows={d.ledger} cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.t.createdAt) }, { key: "t", label: "Type", render: (r) => t(r.t.type.replaceAll("_", " ")) }, { key: "g", label: "Grade", render: (r) => r.grade ?? "—" }, { key: "l", label: "Location", render: (r) => `${r.room ?? t("Receiving area")}${r.crate ? " · " + r.crate : ""}` }, { key: "q", label: "Qty (kg)", align: "end", render: (r) => <span className={r.t.qtyKg < 0 ? "text-red-600" : "text-brand-700"}>{r.t.qtyKg > 0 ? "+" : ""}{r.t.qtyKg}</span> }, { key: "v", label: "Value", align: "end", render: (r) => fmtMoney(r.t.valueBase, base) }, { key: "r", label: "Reason", render: (r) => r.t.reason }]} />
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2"><Attachments s={s} entityType="lot" entityId={id} /><Card title={t("Lot data")}><KV items={[[t("Origin"), l.origin], [t("Gross purchased"), fmtKg(l.grossKg)], [t("Accepted"), fmtKg(l.acceptedKg)], [t("Rejected"), fmtKg(l.rejectedKg)], [t("Damaged"), fmtKg(l.damagedKg)], [t("Received at"), fmtDateTime(l.receivedAt)], [t("Last inspection"), fmtDateTime(l.lastInspectionAt)]]} /></Card></div>
    </>
  );
}
