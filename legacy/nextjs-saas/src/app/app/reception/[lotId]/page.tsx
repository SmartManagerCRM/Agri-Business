import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, Alert, KV } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { purchaseLots, products, suppliers } from "@/db/schema";
import { receiveLotAction } from "@/app/actions/purchasing";
import { loadOptions } from "@/lib/entities";
import { fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function ReceiveForm({ params }: { params: Promise<{ lotId: string }> }) {
  const { lotId } = await params; if (!/^[0-9a-f-]{36}$/i.test(lotId)) notFound();
  const s = await requireModule("reception", "manage"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ l: purchaseLots, product: products.name, supplier: suppliers.name }).from(purchaseLots).innerJoin(products, eq(products.id, purchaseLots.productId)).innerJoin(suppliers, eq(suppliers.id, purchaseLots.supplierId)).where(and(eq(purchaseLots.id, lotId), eq(purchaseLots.tenantId, ctx.tenantId)));
    return r ? { ...r, grades: await loadOptions(tx, ctx, "grades") } : null;
  });
  if (!d) notFound();
  if (d.l.status !== "pending_reception") return <Alert tone="warn">{t("Reception for this lot is already completed.")}</Alert>;
  return (
    <>
      <PageHeader title={`${t("Receive")} ${d.l.lotNo}`} subtitle={`${d.supplier} · ${d.product}`} back={{ href: "/app/reception", label: "Reception & QC" }} />
      <Card className="mb-4"><KV items={[[t("Expected"), fmtKg(d.l.grossKg)], [t("Already received"), fmtKg(d.l.receivedKg)], [t("Acquisition cost"), `${d.l.totalCostBase}`]]} /></Card>
      <ActionForm action={receiveLotAction} submit="Confirm reception" className="space-y-4">
        <input type="hidden" name="lotId" value={lotId} />
        <Card title={t("Weights")}><FormGrid cols={3}>
          <Field label="Weight unit" name="receivedUnit" type="select" required defaultValue="kg" options={["kg", "ton"]} />
          <Field label="Actual received weight" name="receivedKg" type="number" required min={0} /><Field label="Number of plastic crates" name="crateCount" type="number" min={0} help="Average weight per crate is calculated automatically." />
          <Field label="Accepted quantity" name="acceptedKg" type="number" required min={0} /><Field label="Rejected quantity" name="rejectedKg" type="number" min={0} /><Field label="Damaged quantity" name="damagedKg" type="number" min={0} />
        </FormGrid></Card>
        <Card title={t("Quality")}><FormGrid cols={3}>
          <Field label="Quality grade" name="gradeId" type="select" options={d.grades} /><Field label="Product condition" name="condition" type="select" options={["excellent", "good", "fair", "poor"]} />
          <Field label="Final delivery for this lot" name="complete" type="checkbox" defaultValue={true} />
          <Field label="Inspection notes" name="notes" type="textarea" span={3} />
          <div className="sm:col-span-3"><label className="label">{t("Photos")}</label><input type="file" name="photos" multiple accept="image/*" capture="environment" className="input" /></div>
        </FormGrid></Card>
      </ActionForm>
      <p className="mt-3 text-xs text-slate-500">{t("Accepted stock enters the inventory ledger in the receiving area; assign it to crates / cold rooms from the lot page or the Crates module.")}</p>
    </>
  );
}
