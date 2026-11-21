import Link from "next/link";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, Alert, Badge } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { loadOptions } from "@/lib/entities";
import { lotProfitability, productProfitability, recommendations } from "@/services/analytics";
import { fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function Insights({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("analytics"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => ({ recs: await recommendations(tx, ctx, sp), prod: await productProfitability(tx, ctx, sp), lots: await lotProfitability(tx, ctx, sp), products: await loadOptions(tx, ctx, "products") }));
  const m = (n: number | null) => (n === null ? "—" : fmtMoney(n, base));
  const sellFirst = d.recs.filter((r) => r.action === "sell_now" || r.action === "sell_soon");
  const inspect = d.recs.filter((r) => r.needsInspection);
  const risky = d.recs.filter((r) => r.risk !== "low");
  const potTotal = d.lots.filter((l) => l.potentialProfit !== null).reduce((a, l) => a + (l.potentialProfit ?? 0), 0);
  const withPrice = d.lots.filter((l) => l.potentialProfit !== null).length;
  const best = [...d.prod].filter((p) => p.hasPotential && p.remainingKg > 0).sort((a, b) => b.potential / b.remainingKg - a.potential / a.remainingKg).slice(0, 5);
  return (
    <>
      <PageHeader title="Business insights" subtitle={t("Rule-based analysis of your own data. Confirmed results and estimates are clearly separated.")} />
      <Alert tone="warn">{t("Recommendations are decision support, not guarantees. They rely on market prices you entered and configured storage costs; forecasts are marked EST.")}</Alert>
      <FilterBar values={sp} filters={[{ name: "productId", label: "Product", options: d.products }]} />
      <Grid cols={4} className="mb-4">
        <Stat label={t("Lots to sell first")} value={sellFirst.length} tone={sellFirst.length ? "warn" : undefined} /><Stat label={t("Lots to inspect")} value={inspect.length} /><Stat label={t("Risky lots")} value={risky.length} tone={risky.length ? "bad" : undefined} />
        <Stat label={t("Profit if all stock sold at latest entered prices")} value={withPrice ? m(potTotal) : "—"} estimate hint={withPrice ? `${withPrice} ${t("lots with a market price")}` : t("Enter market prices to enable")} tone={potTotal >= 0 ? "good" : "bad"} />
      </Grid>
      <Card title={t("Recommended actions per lot (priority order)")} pad={false}>
        <DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={d.recs} empty="No stock to analyze." cols={[
          { key: "l", label: "Lot", render: (r) => r.lotNo }, { key: "p", label: "Product", render: (r) => r.productName }, { key: "q", label: "Stock", align: "end", render: (r) => fmtKg(r.qtyKg) }, { key: "a", label: "Age", align: "end", render: (r) => `${r.ageDays} d${r.daysToDeadline !== null ? ` / ${r.daysToDeadline} d ${t("left")}` : ""}` },
          { key: "be", label: "Break-even / kg", align: "end", render: (r) => m(r.breakEvenPerKg) }, { key: "mp", label: "Market / kg", align: "end", render: (r) => m(r.marketPriceKg) }, { key: "mg", label: "Margin / kg", align: "end", render: (r) => (r.marginPerKg === null ? "—" : <span className={r.marginPerKg >= 0 ? "text-brand-700" : "text-red-600"}>{m(r.marginPerKg)}</span>) },
          { key: "risk", label: "Risk", render: (r) => <StatusBadge value={r.risk} /> }, { key: "act", label: "Suggested action", render: (r) => <StatusBadge value={r.action} /> }, { key: "why", label: "Why", className: "max-w-sm text-xs", render: (r) => r.reasons.map((x) => t(x)).join(" · ") }]} />
      </Card>
      <Card title={t("Continue storing? — economics estimate (30 days)")} className="mt-4" pad={false}>
        <DataTable rows={d.recs.filter((r) => r.storageEconomics)} empty="Enter market prices to enable storage economics." cols={[
          { key: "l", label: "Lot", render: (r) => r.lotNo }, { key: "p", label: "Product", render: (r) => r.productName },
          { key: "n", label: "Sell now / kg", align: "end", render: (r) => m(r.storageEconomics!.netNowPerKg) }, { key: "e", label: "Expected price in 30 d", align: "end", render: (r) => m(r.storageEconomics!.expectedPriceKg) }, { key: "d", label: "Deterioration", align: "end", render: (r) => `${r.storageEconomics!.deteriorationPct.toFixed(1)}%` },
          { key: "s", label: "Extra storage / kg", align: "end", render: (r) => m(r.storageEconomics!.extraStorageCostPerKg) }, { key: "w", label: "Net if waiting / kg", align: "end", render: (r) => <b>{m(r.storageEconomics!.netWaitPerKg)}</b> }, { key: "c", label: "Confidence", render: (r) => <Badge tone={r.priceConfidence === "medium" ? "yellow" : "gray"}>{t(r.priceConfidence)}</Badge> }, { key: "b", label: "Basis", className: "text-xs", render: (r) => r.storageEconomics!.basis }]} />
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t("Highest potential margin per kg (estimate)")} pad={false}><DataTable rows={best} empty="Enter market prices to rank products." cols={[{ key: "n", label: "Product", render: (r) => r.name }, { key: "k", label: "Remaining", align: "end", render: (r) => fmtKg(r.remainingKg) }, { key: "m", label: "Potential / kg", align: "end", render: (r) => m(r.potential / r.remainingKg) }, { key: "t", label: "Potential total", align: "end", render: (r) => m(r.potential) }]} /></Card>
        <Card title={t("Best performing products (realized)")} pad={false}><DataTable rows={d.prod.slice(0, 5)} cols={[{ key: "n", label: "Product", render: (r) => r.name }, { key: "r", label: "Revenue", align: "end", render: (r) => m(r.revenue) }, { key: "p", label: "Realized profit", align: "end", render: (r) => m(r.realized) }]} /></Card>
      </div>
      <p className="mt-3 text-xs text-slate-500">{t("Need details on a specific question?")} <Link href="/app/assistant" className="underline">{t("Ask the assistant")}</Link></p>
    </>
  );
}
