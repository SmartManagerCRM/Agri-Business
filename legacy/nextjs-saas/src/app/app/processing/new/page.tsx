import { and, asc, eq, gt } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, Alert } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { loadOptions } from "@/lib/entities";
import { loadPlacements } from "@/lib/placements";
import { grades, inventoryBalances, purchaseLots } from "@/db/schema";
import { createProcessingAction } from "@/app/actions/production";
import { today, fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import { sql } from "drizzle-orm";

export default async function NewProcessing({ searchParams }: { searchParams: Promise<{ productId?: string }> }) {
  const s = await requireModule("processing", "manage"); const t = await getT(); const { productId } = await searchParams;
  const d = await tenantRun(s, async (tx, ctx) => {
    const products = await loadOptions(tx, ctx, "products");
    if (!productId) return { products };
    const lots = await tx.select({ lotNo: purchaseLots.lotNo, id: purchaseLots.id, kg: sql<number>`sum(${inventoryBalances.qtyKg})::float` }).from(inventoryBalances).innerJoin(purchaseLots, eq(purchaseLots.id, inventoryBalances.lotId))
      .where(and(eq(inventoryBalances.tenantId, ctx.tenantId), eq(inventoryBalances.productId, productId), eq(inventoryBalances.stockKind, "raw"), gt(inventoryBalances.qtyKg, 0))).groupBy(purchaseLots.id).orderBy(asc(purchaseLots.receivedAt));
    return { products, lots, grades: await tx.select().from(grades).where(eq(grades.tenantId, ctx.tenantId)).orderBy(asc(grades.rank)), places: await loadPlacements(tx, ctx), currencies: await loadOptions(tx, ctx, "currencies") };
  });
  return (
    <>
      <PageHeader title="New processing operation" back={{ href: "/app/processing", label: "Sorting & processing" }} />
      <Card className="mb-4"><form className="flex flex-wrap items-end gap-3"><div className="min-w-[220px] flex-1"><Field label="Product to process" name="productId" type="select" required options={d.products} defaultValue={productId} /></div><button className="btn-primary">{t("Continue")}</button></form></Card>
      {productId && "lots" in d && (d.lots!.length === 0 ? <Alert tone="warn">{t("No raw stock of this product is available.")}</Alert> : (
        <ActionForm action={createProcessingAction} submit="Record processing" className="space-y-4">
          <input type="hidden" name="productId" value={productId} />
          <Card title={t("Input (taken from stock using the company allocation strategy)")}><FormGrid cols={3}>
            <Field label="Processing date" name="processedAt" type="date" required defaultValue={today()} /><Field label="Input quantity (kg)" name="inputKg" type="number" required min={0} /><Field label="Only from grade" name="inputGradeId" type="select" options={d.grades!.map((g) => ({ value: g.id, label: g.name }))} empty="Any grade" />
            <div className="sm:col-span-3"><span className="label">{t("Restrict to lots (optional — leave empty for automatic FIFO/FEFO)")}</span><div className="flex flex-wrap gap-3 rounded-lg border border-slate-200 p-2">{d.lots!.map((l) => <label key={l.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="lotIds" value={l.id} className="rounded" />{l.lotNo} ({fmtKg(l.kg)})</label>)}</div></div>
          </FormGrid></Card>
          <Card title={t("Output by grade (kg)")}><FormGrid cols={3}>
            {d.grades!.filter((g) => !g.isRejected).map((g) => <Field key={g.id} label={g.name} name={`out_${g.id}`} type="number" min={0} />)}
            <Field label="Losses (kg)" name="lossKg" type="number" min={0} /><Field label="Damaged (kg)" name="damagedKg" type="number" min={0} />
          </FormGrid><p className="mt-2 text-xs text-slate-500">{t("Input must equal outputs + losses + damaged. Output cost = input cost + processing expenses, spread over the good output.")}</p></Card>
          <Card title={t("Costs & people")}><FormGrid cols={3}><Field label="Processing expenses" name="expenseAmount" type="number" min={0} /><Field label="Currency" name="currency" type="select" required defaultValue={s.tenant!.baseCurrency} options={d.currencies} /><Field label="Rate (optional)" name="fxRate" type="number" />
            <Field label="Employees involved" name="employees" /><Field label="Store output in" name="target" type="select" options={d.places!.filter((p) => p.value !== "dock" && p.value.startsWith("room:"))} empty="Receiving area" /><Field label="Notes" name="notes" type="textarea" span={3} /></FormGrid></Card>
        </ActionForm>))}
    </>
  );
}
