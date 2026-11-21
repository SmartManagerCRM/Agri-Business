import { and, asc, eq, gt } from "drizzle-orm";
import { sql } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, Alert } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { loadOptions } from "@/lib/entities";
import { loadPlacements } from "@/lib/placements";
import { grades, inventoryBalances, packagingFormats, purchaseLots } from "@/db/schema";
import { createPackagingAction } from "@/app/actions/production";
import { fmtKg, today } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function NewPackaging({ searchParams }: { searchParams: Promise<{ productId?: string }> }) {
  const s = await requireModule("packaging", "manage"); const t = await getT(); const { productId } = await searchParams;
  const d = await tenantRun(s, async (tx, ctx) => {
    const products = await loadOptions(tx, ctx, "products");
    if (!productId) return { products };
    const lots = await tx.select({ lotNo: purchaseLots.lotNo, id: purchaseLots.id, kg: sql<number>`sum(${inventoryBalances.qtyKg})::float` }).from(inventoryBalances).innerJoin(purchaseLots, eq(purchaseLots.id, inventoryBalances.lotId)).where(and(eq(inventoryBalances.tenantId, ctx.tenantId), eq(inventoryBalances.productId, productId), eq(inventoryBalances.stockKind, "raw"), gt(inventoryBalances.qtyKg, 0))).groupBy(purchaseLots.id).orderBy(asc(purchaseLots.receivedAt));
    return { products, lots, grades: await tx.select().from(grades).where(eq(grades.tenantId, ctx.tenantId)).orderBy(asc(grades.rank)), formats: await tx.select().from(packagingFormats).where(and(eq(packagingFormats.tenantId, ctx.tenantId), eq(packagingFormats.active, true))).orderBy(asc(packagingFormats.netKg)), materials: await loadOptions(tx, ctx, "packagingMaterials"), places: await loadPlacements(tx, ctx), currencies: await loadOptions(tx, ctx, "currencies") };
  });
  return (
    <>
      <PageHeader title="New packaging operation" back={{ href: "/app/packaging", label: "Packaging" }} />
      <Card className="mb-4"><form className="flex flex-wrap items-end gap-3"><div className="min-w-[220px] flex-1"><Field label="Product to package" name="productId" type="select" required options={d.products} defaultValue={productId} /></div><button className="btn-primary">{t("Continue")}</button></form></Card>
      {productId && "lots" in d && (d.lots!.length === 0 ? <Alert tone="warn">{t("No raw/graded stock of this product is available to package. Receive or process stock first.")}</Alert> : (
        <ActionForm action={createPackagingAction} submit="Create finished goods" className="space-y-4">
          <input type="hidden" name="productId" value={productId} />
          <Card title={t("What to pack")}><FormGrid cols={3}>
            <Field label="Date" name="packagedAt" type="date" required defaultValue={today()} /><Field label="Grade" name="gradeId" type="select" options={d.grades!.map((g) => ({ value: g.id, label: g.name }))} empty="Any grade" /><Field label="Packaging format" name="formatId" type="select" required options={d.formats!.map((f) => ({ value: f.id, label: `${f.name} (${f.netKg} kg)` }))} />
            <Field label="Number of units" name="units" type="number" required min={1} step={1} help="Stock consumed = units × net weight." />
            <div className="sm:col-span-2"><span className="label">{t("Restrict to lots (optional)")}</span><div className="flex flex-wrap gap-3 rounded-lg border border-slate-200 p-2">{d.lots!.map((l) => <label key={l.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="lotIds" value={l.id} className="rounded" />{l.lotNo} ({fmtKg(l.kg)})</label>)}</div></div>
          </FormGrid></Card>
          <Card title={t("Packaging, labor & processing costs")}><FormGrid cols={3}>
            <Field label="Packaging material (consumed from stock)" name="materialId" type="select" options={d.materials} empty="None" /><Field label="Material quantity" name="materialQty" type="number" min={0} help="Defaults to the number of units." />
            <Field label="Currency of costs below" name="currency" type="select" required defaultValue={s.tenant!.baseCurrency} options={d.currencies} />
            <Field label="Labor cost" name="laborCost" type="number" min={0} /><Field label="Processing cost" name="processingCost" type="number" min={0} /><Field label="Rate (optional)" name="fxRate" type="number" />
            <Field label="Store finished goods in" name="target" type="select" options={d.places!.filter((p) => p.value.startsWith("room:"))} empty="Receiving area" /><Field label="Notes" name="notes" span={2} />
          </FormGrid></Card>
        </ActionForm>))}
    </>
  );
}
