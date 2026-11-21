import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can, hasFeature } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, LinkButton, Badge, Alert } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { MultiChart } from "@/components/Charts";
import { expenses, payments } from "@/db/schema";
import { cashFlowSeries, companySummary, lotProfitability, monthlySeries, productProfitability } from "@/services/analytics";
import { fmtDate, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("finance"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const analytics = hasFeature(s, "finance_analytics");
  const d = await tenantRun(s, async (tx, ctx) => ({
    sum: await companySummary(tx, ctx, sp), monthly: await monthlySeries(tx, ctx, sp), cash: await cashFlowSeries(tx, ctx, sp),
    prod: analytics ? await productProfitability(tx, ctx, sp) : [], lots: analytics ? (await lotProfitability(tx, ctx, sp)).filter((l) => l.revenue > 0 || l.remainingKg > 0).slice(0, 15) : [],
    pays: await tx.select().from(payments).where(eq(payments.tenantId, ctx.tenantId)).orderBy(desc(payments.paidAt), desc(payments.createdAt)).limit(30),
    exps: await tx.select().from(expenses).where(eq(expenses.tenantId, ctx.tenantId)).orderBy(desc(expenses.expenseDate)).limit(15),
  }));
  const x = d.sum; const m = (n: number) => fmtMoney(n, base);
  return (
    <>
      <PageHeader title="Finance" actions={can(s, "finance.manage") ? <><LinkButton href="/app/data/expenses/new">+ {t("Expense")}</LinkButton><LinkButton href="/app/data/exchange-rates" variant="ghost">{t("Exchange rates")}</LinkButton><LinkButton href="/app/reports/financial" variant="ghost">{t("Financial report")}</LinkButton></> : undefined} />
      <FilterBar values={sp} filters={[{ name: "from", label: "From", type: "date" }, { name: "to", label: "To", type: "date" }]} />
      <Grid cols={4} className="mb-4">
        <Stat label={t("Sales revenue (delivered)")} value={m(x.revenue)} /><Stat label={t("Cost of goods sold")} value={m(x.cogs)} /><Stat label={t("Gross profit")} value={m(x.grossProfit)} tone={x.grossProfit >= 0 ? "good" : "bad"} /><Stat label={t("Operating expenses")} value={m(x.operatingExpenses)} />
        <Stat label={t("Net operating result")} value={m(x.netOperatingResult)} tone={x.netOperatingResult >= 0 ? "good" : "bad"} /><Stat label={t("Accounts payable")} value={m(x.supplierOutstanding)} tone={x.supplierOutstanding > 0 ? "warn" : undefined} /><Stat label={t("Accounts receivable")} value={m(x.customerOutstanding)} tone={x.customerOutstanding > 0 ? "warn" : undefined} /><Stat label={t("Inventory at cost")} value={m(x.inventoryValue)} />
      </Grid>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={t("Revenue, COGS & expenses")}><MultiChart data={d.monthly} x="month" kind="composed" series={[{ key: "revenue", label: "Revenue" }, { key: "cogs", label: "COGS" }, { key: "expenses", label: "Expenses" }, { key: "net", label: "Net result", type: "line" }]} /></Card>
        <Card title={t("Cash flow (payments in / out)")}><MultiChart data={d.cash} x="month" kind="composed" series={[{ key: "inflow", label: "Cash in" }, { key: "outflow", label: "Cash out" }, { key: "net", label: "Net cash", type: "line" }]} /></Card>
      </div>
      {analytics ? (<>
        <Card title={t("Profitability by product")} className="mt-4" pad={false}><DataTable rows={d.prod} cols={[{ key: "n", label: "Product", render: (r) => r.name }, { key: "rev", label: "Revenue", align: "end", render: (r) => m(r.revenue) }, { key: "c", label: "COGS", align: "end", render: (r) => m(r.cogs) }, { key: "st", label: "Storage (est.)", align: "end", render: (r) => m(r.storage) }, { key: "p", label: "Realized profit", align: "end", render: (r) => <b className={r.realized >= 0 ? "text-brand-700" : "text-red-600"}>{m(r.realized)}</b> }, { key: "l", label: "Losses", align: "end", render: (r) => m(r.loss) }, { key: "pp", label: "Potential on stock (est.)", align: "end", render: (r) => (r.hasPotential ? m(r.potential) : "—") }]} /></Card>
        <Card title={t("Profitability by purchase lot")} className="mt-4" pad={false}><DataTable rowHref={(r) => `/app/lots/${r.lotId}`} rows={d.lots} cols={[{ key: "l", label: "Lot", render: (r) => r.lotNo }, { key: "p", label: "Product", render: (r) => r.productName }, { key: "a", label: "Acquisition", align: "end", render: (r) => m(r.acquisitionCost) }, { key: "r", label: "Revenue", align: "end", render: (r) => m(r.revenue) }, { key: "pf", label: "Realized profit", align: "end", render: (r) => <b className={r.realizedProfit >= 0 ? "text-brand-700" : "text-red-600"}>{m(r.realizedProfit)}</b> }, { key: "mg", label: "Margin", align: "end", render: (r) => (r.marginPct === null ? "—" : `${r.marginPct.toFixed(1)}%`) }, { key: "rk", label: "Remaining kg", align: "end", render: (r) => r.remainingKg.toFixed(0) }]} /></Card></>
      ) : <div className="mt-4"><Alert tone="info">{t("Profitability analysis by product and lot is part of the Financial analytics feature of your plan.")}</Alert></div>}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t("Latest payments")} pad={false}><DataTable rows={d.pays} cols={[{ key: "r", label: "Reference", render: (r) => r.reference }, { key: "d", label: "Date", render: (r) => fmtDate(r.paidAt) }, { key: "dir", label: "Direction", render: (r) => <Badge tone={r.direction === "in" ? "green" : "orange"}>{r.direction === "in" ? t("received") : t("paid")}</Badge> }, { key: "a", label: "Amount", align: "end", render: (r) => fmtMoney(r.amount, r.currency) }, { key: "b", label: "Base", align: "end", render: (r) => m(r.amountBase) }]} /></Card>
        <Card title={t("Latest expenses")} pad={false}><DataTable rows={d.exps} cols={[{ key: "d", label: "Date", render: (r) => fmtDate(r.expenseDate) }, { key: "c", label: "Category", render: (r) => t(r.category.replaceAll("_", " ")) }, { key: "x", label: "Description", render: (r) => r.description }, { key: "a", label: "Amount", align: "end", render: (r) => fmtMoney(r.amount, r.currency) }]} /></Card>
      </div>
      <p className="mt-3 text-xs text-slate-500">{t("Revenue is recognized at delivery. Storage cost is an accrual estimate (kg-days × cold-room rate); actual electricity and labor are recorded as expenses — do not double count them when reading company-level results.")} <Link href="/app/data/exchange-rates" className="underline">{t("Exchange rates")}</Link></p>
    </>
  );
}
