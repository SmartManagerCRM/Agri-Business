import { and, asc, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { OrderLines } from "@/components/OrderLines";
import { loadOptions } from "@/lib/entities";
import { packagingFormats } from "@/db/schema";
import { createOrderAction } from "@/app/actions/sales";
import { today } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function NewSale({ searchParams }: { searchParams: Promise<{ customerId?: string }> }) {
  const s = await requireModule("sales", "manage"); const t = await getT(); const sp = await searchParams;
  const d = await tenantRun(s, async (tx, ctx) => ({ customers: await loadOptions(tx, ctx, "customers"), products: await loadOptions(tx, ctx, "products"), grades: await loadOptions(tx, ctx, "grades"), currencies: await loadOptions(tx, ctx, "currencies"),
    formats: (await tx.select().from(packagingFormats).where(and(eq(packagingFormats.tenantId, ctx.tenantId), eq(packagingFormats.active, true))).orderBy(asc(packagingFormats.netKg))).map((f) => ({ value: f.id, label: `${f.name}` })) }));
  return (
    <>
      <PageHeader title="New quotation / sales order" back={{ href: "/app/sales", label: "Sales" }} />
      <ActionForm action={createOrderAction} submit="Create" className="space-y-4">
        <Card title={t("Customer & terms")}><FormGrid cols={3}>
          <Field label="Customer" name="customerId" type="select" required options={d.customers} defaultValue={sp.customerId} /><Field label="Sale type" name="saleType" type="select" required defaultValue="local" options={["local", "wholesale", "export"]} /><Field label="Document type" name="status" type="select" required defaultValue="quotation" options={[{ value: "quotation", label: "Quotation (no commitment)" }, { value: "confirmed", label: "Sales order (confirmed)" }]} />
          <Field label="Date" name="orderDate" type="date" required defaultValue={today()} /><Field label="Valid until" name="validUntil" type="date" /><Field label="Payment terms (days)" name="paymentTermsDays" type="number" min={0} help="Defaults from the customer." />
          <Field label="Currency" name="currency" type="select" required defaultValue={s.tenant!.baseCurrency} options={d.currencies} /><Field label="Rate to base (optional)" name="fxRate" type="number" /><Field label="Payment method" name="paymentMethod" type="select" options={["cash", "bank_transfer", "cheque", "credit"]} />
        </FormGrid></Card>
        <Card title={t("Lines")}><OrderLines products={d.products} grades={d.grades} formats={d.formats} /></Card>
        <Card title={t("Charges")}><FormGrid cols={3}><Field label="Discount (amount)" name="discount" type="number" min={0} /><Field label="Transportation" name="transport" type="number" min={0} /><Field label="Other charges" name="otherCharges" type="number" min={0} /><Field label="Notes" name="notes" type="textarea" span={3} /></FormGrid>
          <p className="mt-2 text-xs text-slate-500">{t("Inventory is only reduced when a delivery (stock dispatch) is confirmed.")}</p></Card>
      </ActionForm>
    </>
  );
}
