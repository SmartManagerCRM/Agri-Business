import Link from "next/link";
import { requireSession, tenantRun, can, hasFeature } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, Alert } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { DonutChart, HBarChart, MultiChart } from "@/components/Charts";
import { loadOptions } from "@/lib/entities";
import { coldRoomOccupancy, companySummary, lotProfitability, lotsInStock, lossesByProduct, marketPriceInfo, monthlySeries, productProfitability, recommendations, stockAging, stockByProduct } from "@/services/analytics";
import { crateCounts } from "@/services/crates";
import { throttledAlerts } from "@/services/alerts";
import { fmtKg, fmtMoney, fmtTons } from "@/lib/money";
import { getT } from "@/lib/i18n/server";


export const dynamic = "force-dynamic";
export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireSession(); const t = await getT(); const base = s.tenant!.baseCurrency;
  const fin = can(s, "finance.view"), analytics = hasFeature(s, "finance_analytics"), cr = hasFeature(s, "crates");
  const d = await tenantRun(s, async (tx, ctx) => {
    await throttledAlerts(tx, ctx);
    const sum = await companySummary(tx, ctx, sp), monthly = await monthlySeries(tx, ctx, sp), stock = await stockByProduct(tx, ctx, sp), aging = await stockAging(tx, ctx, sp), rooms = await coldRoomOccupancy(tx, ctx, sp.warehouseId), lots = await lotsInStock(tx, ctx, sp), losses = await lossesByProduct(tx, ctx, sp), prices = await marketPriceInfo(tx, ctx);
    const prod = analytics ? await productProfitability(tx, ctx, sp) : [];
    const lotP = analytics ? await lotProfitability(tx, ctx, sp) : [];
    const recs = analytics ? await recommendations(tx, ctx, sp) : [];
    const names = new Map(stock.map((x) => [x.productId, x.name]));
    return { sum, monthly, stock, aging, rooms, lots, losses, prices, prod, lotP, recs, names, crates: cr ? await crateCounts(tx, ctx) : null,
      opts: { products: await loadOptions(tx, ctx, "products"), suppliers: await loadOptions(tx, ctx, "suppliers"), customers: await loadOptions(tx, ctx, "customers"), warehouses: await loadOptions(tx, ctx, "warehouses") } };
  });
  const x = d.sum; const m = (n: number) => fmtMoney(n, base);
  const estValue = d.recs.length ? d.recs.reduce((a, r) => a + (r.marketPriceKg !== null ? r.marketPriceKg * r.qtyKg : 0), 0) : null;
  const estCovered = d.recs.filter((r) => r.marketPriceKg !== null).reduce((a, r) => a + r.qtyKg, 0);
  const atCostUncovered = d.lots.reduce((a, l) => a + l.valueBase, 0) - d.recs.filter((r) => r.marketPriceKg !== null).reduce((a, r) => a + r.costPerKg * r.qtyKg, 0);
  const potential = d.lotP.filter((l) => l.potentialProfit !== null).reduce((a, l) => a + (l.potentialProfit ?? 0), 0);
  const deadlines = d.lots.filter((l) => l.daysToDeadline !== null && l.daysToDeadline <= 14).sort((a, b) => (a.daysToDeadline ?? 0) - (b.daysToDeadline ?? 0));
  const inspect = d.recs.filter((r) => r.needsInspection);
  const sell = d.recs.filter((r) => r.action === "sell_now" || r.action === "sell_soon");
  const up = [...d.prices.values()].filter((p) => p.direction === "up"), down = [...d.prices.values()].filter((p) => p.direction === "down");
  const cap = d.rooms.reduce((a, r) => a + r.capacityKg, 0), used = d.rooms.reduce((a, r) => a + r.usedKg, 0);
  const topLots = [...d.lotP].filter((l) => l.revenue > 0).sort((a, b) => b.realizedProfit - a.realizedProfit).slice(0, 5);
  const none = d.stock.length === 0 && x.purchasesTotal === 0;
  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${s.tenant!.name} · ${t("all figures are calculated from your actual records")}`} />
      {none && <div className="mb-4"><Alert tone="info">{t("Welcome! Your dashboard fills as you record purchases, receptions and sales.")} <Link href="/app/welcome" className="underline">{t("Getting started")}</Link></Alert></div>}
      <FilterBar values={sp} filters={[{ name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }, { name: "productId", label: "Product", options: d.opts.products }, { name: "warehouseId", label: "Warehouse", options: d.opts.warehouses }, { name: "supplierId", label: "Supplier", options: d.opts.suppliers }, { name: "customerId", label: "Customer", options: d.opts.customers }]} />
      {fin && (<>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{t("Financial indicators")}</h2>
        <Grid cols={4} className="mb-5">
          <Stat label={t("Inventory acquisition value")} value={m(x.inventoryValue)} hint={t("current stock at cost incl. processing")} />
          <Stat label={t("Est. current inventory value")} value={estValue === null ? "—" : m(estValue + atCostUncovered)} estimate hint={estValue === null ? t("enable with market prices") : `${t("market price on")} ${fmtKg(estCovered)}`} />
          <Stat label={t("Total purchasing")} value={m(x.purchasesTotal)} /><Stat label={t("Sales revenue")} value={m(x.revenue)} />
          <Stat label={t("Realized gross profit")} value={m(x.grossProfit)} tone={x.grossProfit >= 0 ? "good" : "bad"} /><Stat label={t("Est. potential profit on stock")} value={d.lotP.some((l) => l.potentialProfit !== null) ? m(potential) : "—"} estimate />
          <Stat label={t("Owed to suppliers")} value={m(x.supplierOutstanding)} tone={x.supplierOutstanding > 0 ? "warn" : undefined} href="/app/purchases?status=unpaid" /><Stat label={t("Owed by customers")} value={m(x.customerOutstanding)} tone={x.customerOutstanding > 0 ? "warn" : undefined} />
          <Stat label={t("Operating expenses")} value={m(x.operatingExpenses)} /><Stat label={t("Net operating result")} value={m(x.netOperatingResult)} tone={x.netOperatingResult >= 0 ? "good" : "bad"} />
        </Grid></>)}
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{t("Inventory indicators")}</h2>
      <Grid cols={4} className="mb-5">
        <Stat label={t("Total stock")} value={fmtKg(x.inventoryKg)} hint={fmtTons(x.inventoryKg)} href="/app/inventory" /><Stat label={t("Active purchase lots")} value={x.activeLots} href="/app/lots" />
        {d.crates && <Stat label={t("Crates occupied / empty")} value={`${d.crates.occupied} / ${d.crates.empty}`} hint={`${d.crates.total} ${t("total")}`} href="/app/crates" />}
        <Stat label={t("Cold room occupancy")} value={cap ? `${((used / cap) * 100).toFixed(0)}%` : "—"} hint={`${fmtTons(used)} / ${fmtTons(cap)}`} href="/app/warehouses" />
        <Stat label={t("Approaching storage deadline")} value={deadlines.length} tone={deadlines.length ? "warn" : undefined} /><Stat label={t("Requiring inspection")} value={analytics ? inspect.length : "—"} /><Stat label={t("Total stock losses")} value={fmtKg(x.lossKg)} hint={m(x.lossValue)} tone={x.lossKg > 0 ? "warn" : undefined} />
      </Grid>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Purchases versus sales")}><MultiChart data={d.monthly} x="month" series={[{ key: "purchases", label: "Purchases" }, { key: "revenue", label: "Sales", color: "#f97d16" }]} /></Card>
        <Card title={t("Revenue and expenses")}><MultiChart data={d.monthly} x="month" kind="area" series={[{ key: "revenue", label: "Revenue" }, { key: "expenses", label: "Expenses", color: "#c2410c" }]} /></Card>
        <Card title={t("Monthly profitability")}><MultiChart data={d.monthly} x="month" kind="composed" series={[{ key: "grossProfit", label: "Gross profit" }, { key: "net", label: "Net result", type: "line", color: "#f97d16" }]} /></Card>
        <Card title={t("Inventory value by product")}><DonutChart data={d.stock.map((p) => ({ name: p.name, value: Math.round(p.value) }))} /></Card>
        <Card title={t("Stock by product (kg)")}><HBarChart data={d.stock.map((p) => ({ name: p.name, value: Math.round(p.kg) }))} unit="kg" /></Card>
        <Card title={t("Product profitability (realized)")}>{analytics ? <HBarChart data={d.prod.map((p) => ({ name: p.name, value: Math.round(p.realized) }))} /> : <p className="py-8 text-center text-sm text-slate-500">{t("Part of the Financial analytics feature.")}</p>}</Card>
        <Card title={t("Storage utilization (%)")}><HBarChart data={d.rooms.map((r) => ({ name: r.name, value: r.capacityKg ? Math.round((r.usedKg / r.capacityKg) * 100) : 0 }))} unit="%" /></Card>
        <Card title={t("Stock aging (kg)")}><MultiChart data={d.aging} x="bucket" series={[{ key: "kg", label: "kg", color: "#2b7436" }]} height={240} /></Card>
        <Card title={t("Product losses (kg)")}><HBarChart data={d.losses.map((l) => ({ name: l.name, value: Math.round(l.kg) }))} unit="kg" /></Card>
        <Card title={t("Products approaching storage deadlines")} pad={false}><DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={deadlines} empty="No lot is close to its storage deadline." cols={[{ key: "l", label: "Lot", render: (r) => r.lotNo }, { key: "p", label: "Product", render: (r) => r.productName }, { key: "k", label: "Stock", align: "end", render: (r) => fmtKg(r.qtyKg) }, { key: "d", label: "Days left", align: "end", render: (r) => <b className={(r.daysToDeadline ?? 0) < 0 ? "text-red-600" : "text-accent-600"}>{r.daysToDeadline}</b> }]} /></Card>
      </div>
      {analytics && (<>
        <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">{t("Business indicators")}</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <Card title={t("Recommended to sell")} pad={false}><DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={sell.slice(0, 6)} empty="Nothing urgent to sell." cols={[{ key: "l", label: "Lot", render: (r) => `${r.lotNo} · ${r.productName}` }, { key: "a", label: "Action", render: (r) => <StatusBadge value={r.action} /> }]} /></Card>
          <Card title={t("Recommended to inspect")} pad={false}><DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={inspect.slice(0, 6)} empty="No inspections due." cols={[{ key: "l", label: "Lot", render: (r) => `${r.lotNo} · ${r.productName}` }, { key: "d", label: "Age", align: "end", render: (r) => `${r.ageDays} d` }]} /></Card>
          <Card title={t("Most profitable lots")} pad={false}><DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={topLots} empty="No sales yet." cols={[{ key: "l", label: "Lot", render: (r) => `${r.lotNo} · ${r.productName}` }, { key: "p", label: "Profit", align: "end", render: (r) => m(r.realizedProfit) }]} /></Card>
          <Card title={t("Market prices rising")} pad={false}><DataTable rows={up} empty="No rising prices detected." cols={[{ key: "p", label: "Product", render: (r) => d.names.get(r.productId) ?? d.opts.products.find((o) => o.value === r.productId)?.label ?? "—" }, { key: "t", label: "Trend / month", align: "end", render: (r) => `+${r.trendPctMonth?.toFixed(1)}%` }]} /></Card>
          <Card title={t("Market prices declining")} pad={false}><DataTable rows={down} empty="No declining prices detected." cols={[{ key: "p", label: "Product", render: (r) => d.names.get(r.productId) ?? d.opts.products.find((o) => o.value === r.productId)?.label ?? "—" }, { key: "t", label: "Trend / month", align: "end", render: (r) => `${r.trendPctMonth?.toFixed(1)}%` }]} /></Card>
          <Card title={t("Best-performing products")} pad={false}><DataTable rows={d.prod.slice(0, 5)} empty="No sales yet." cols={[{ key: "n", label: "Product", render: (r) => r.name }, { key: "p", label: "Profit", align: "end", render: (r) => m(r.realized) }]} /></Card>
        </div></>)}
    </>
  );
}
