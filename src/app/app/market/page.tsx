import { and, asc, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, LinkButton, Badge, Alert } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { MultiChart } from "@/components/Charts";
import { ProfitCalculator } from "@/components/ProfitCalculator";
import { loadOptions } from "@/lib/entities";
import { marketPrices, priceTargets, products } from "@/db/schema";
import { fxMap, marketPriceInfo, recommendations } from "@/services/analytics";
import { fmtDate, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function MarketPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("market"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const opts = await loadOptions(tx, ctx, "products");
    const pid = sp.productId ?? opts[0]?.value;
    const hist = pid ? await tx.select().from(marketPrices).where(and(eq(marketPrices.tenantId, ctx.tenantId), eq(marketPrices.productId, pid))).orderBy(asc(marketPrices.priceDate)) : [];
    const latest = await tx.select({ m: marketPrices, product: products.name }).from(marketPrices).innerJoin(products, eq(products.id, marketPrices.productId)).where(eq(marketPrices.tenantId, ctx.tenantId)).orderBy(desc(marketPrices.priceDate), desc(marketPrices.createdAt)).limit(25);
    const info = await marketPriceInfo(tx, ctx); const recs = await recommendations(tx, ctx, {}); const fx = await fxMap(tx, ctx);
    const targets = await tx.select({ t: priceTargets, product: products.name }).from(priceTargets).innerJoin(products, eq(products.id, priceTargets.productId)).where(and(eq(priceTargets.tenantId, ctx.tenantId), eq(priceTargets.active, true)));
    return { opts, pid, hist, latest, info, recs, targets, fx };
  });
  const rec = d.recs.filter((r) => r.productId === d.pid);
  const kg = rec.reduce((a, r) => a + r.qtyKg, 0);
  const avg = (k: "costPerKg" | "storageCostPerKg") => (kg ? rec.reduce((a, r) => a + r[k] * r.qtyKg, 0) / kg : 0);
  const pi = d.pid ? d.info.get(d.pid) : undefined;
  const chart = d.hist.map((h) => ({ date: fmtDate(h.priceDate), wholesale: h.wholesalePrice, retail: h.retailPrice }));
  const tgt = d.targets.find((x) => x.t.productId === d.pid);
  return (
    <>
      <PageHeader title="Market price monitoring" subtitle={t("Prices are entered manually from your own sources — no market data is invented. The architecture is ready for future price API integrations.")} actions={can(s, "market.manage") ? <><LinkButton href={`/app/data/market-prices/new${d.pid ? `?productId=${d.pid}` : ""}`}>+ {t("Add market price")}</LinkButton><LinkButton href="/app/data/price-targets" variant="ghost">{t("Target prices")}</LinkButton><LinkButton href="/app/data/market-prices" variant="ghost">{t("All prices")}</LinkButton></> : undefined} />
      <FilterBar values={{ productId: d.pid }} filters={[{ name: "productId", label: "Product", options: d.opts }]} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t("Price history")} className="lg:col-span-2">
          <MultiChart data={chart} x="date" kind="line" series={[{ key: "wholesale", label: "Wholesale", color: "#2b7436" }, { key: "retail", label: "Retail", color: "#f97d16" }]} />
          {pi && <p className="mt-2 text-xs text-slate-500">{t("Latest")}: <b>{fmtMoney(pi.priceKg, base)}/kg</b> ({fmtDate(pi.date)}) · {t("trend")}: {pi.trendPctMonth === null ? t("not enough data") : `${pi.trendPctMonth.toFixed(1)}% / ${t("month")}`} · {pi.points} {t("price points")}</p>}
        </Card>
        <Card title={t("Your position")}>
          {kg > 0 ? (<div className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">{t("Stock")}</span><b>{kg.toLocaleString()} kg</b></div>
            <div className="flex justify-between"><span className="text-slate-500">{t("Avg cost / kg (incl. processing)")}</span><b>{fmtMoney(avg("costPerKg"), base)}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">{t("Storage accrued / kg")}</span><b>{fmtMoney(avg("storageCostPerKg"), base)}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">{t("Break-even / kg")}</span><b>{fmtMoney(avg("costPerKg") + avg("storageCostPerKg"), base)}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">{t("Market price")}</span><b>{pi ? fmtMoney(pi.priceKg, base) : "—"}</b></div>
            <div className="flex justify-between"><span className="text-slate-500">{t("Target price")}</span><b>{tgt ? `${tgt.t.targetPricePerKg} ${tgt.t.currency}` : "—"}</b></div>
          </div>) : <p className="text-sm text-slate-500">{t("No stock of this product.")}</p>}
        </Card>
      </div>
      <Card title={t("Profitability calculator")} className="mt-4">
        <ProfitCalculator key={d.pid} currency={base} init={{ purchasePrice: kg ? Number((avg("costPerKg") * 0.85).toFixed(3)) : 1.2, acquisitionExpenses: kg ? Number((avg("costPerKg") * 0.15).toFixed(3)) : 0.25, storageExpenses: Number(avg("storageCostPerKg").toFixed(3)), packagingExpenses: 0, sellingPrice: pi ? Number(pi.priceKg.toFixed(3)) : 0 }} />
        {!kg && <p className="mt-3 text-xs text-slate-500">{t("Example values shown. Replace them with your own figures.")}</p>}
        {kg > 0 && <p className="mt-3 text-xs text-slate-500">{t("Pre-filled from your current stock: purchase/acquisition split is indicative — edit as needed.")}</p>}
      </Card>
      <Card title={t("Latest entered prices")} className="mt-4" pad={false}>
        <DataTable rows={d.latest} empty="No market prices entered yet." cols={[{ key: "d", label: "Date", render: (r) => fmtDate(r.m.priceDate) }, { key: "p", label: "Product", render: (r) => r.product }, { key: "m", label: "Market", render: (r) => `${r.m.market}${r.m.country ? ` (${r.m.country})` : ""}` }, { key: "w", label: "Wholesale", align: "end", render: (r) => (r.m.wholesalePrice !== null ? `${r.m.wholesalePrice} ${r.m.currency}` : "—") }, { key: "r", label: "Retail", align: "end", render: (r) => (r.m.retailPrice !== null ? `${r.m.retailPrice} ${r.m.currency}` : "—") }, { key: "s", label: "Source", render: (r) => r.m.source }]} />
      </Card>
      {d.targets.length === 0 && <div className="mt-4"><Alert tone="info">{t("Set target selling prices to be notified when the market reaches them.")}</Alert></div>}
      <Badge>{""}</Badge>
    </>
  );
}
