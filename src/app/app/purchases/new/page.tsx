import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { createPurchaseAction } from "@/app/actions/purchasing";
import { loadOptions } from "@/lib/entities";
import { PurchaseCalc } from "@/components/LiveCalc";
import { today } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export default async function NewPurchase() {
  const s = await requireModule("purchases", "manage"); const t = await getT();
  const o = await tenantRun(s, async (tx, ctx) => ({ suppliers: await loadOptions(tx, ctx, "suppliers"), products: await loadOptions(tx, ctx, "products"), currencies: await loadOptions(tx, ctx, "currencies") }));
  return (
    <>
      <PageHeader title="New purchase" subtitle={t("A unique purchase lot (LOT-YYYY-NNNNNN) is generated automatically and a reception task is created.")} back={{ href: "/app/purchases", label: "Purchases" }} />
      <ActionForm action={createPurchaseAction} submit="Create purchase & lot" className="space-y-4">
        <Card title={t("Supplier & product")}><FormGrid cols={3}>
          <Field label="Supplier" name="supplierId" type="select" required options={o.suppliers} />
          <Field label="Product" name="productId" type="select" required options={o.products} />
          <Field label="Variety" name="varietyName" />
          <Field label="Origin" name="origin" /><Field label="Purchase date" name="purchaseDate" type="date" required defaultValue={today()} /><Field label="Payment due date" name="dueDate" type="date" help="Defaults from the supplier's payment terms." />
        </FormGrid></Card>
        <Card title={t("Quantity & price")}><FormGrid cols={3}>
          <Field label="Quantity" name="quantity" type="number" required min={0} step="any" /><Field label="Quantity unit" name="qtyUnit" type="select" required defaultValue="kg" options={["kg", "ton"]} />
          <div />
          <Field label="Price" name="price" type="number" required min={0} step="any" /><Field label="Price unit" name="priceUnit" type="select" required defaultValue="kg" options={[{ value: "kg", label: "per kg" }, { value: "ton", label: "per ton" }]} />
          <Field label="Currency" name="currency" type="select" required defaultValue={s.tenant!.baseCurrency} options={o.currencies} />
          <Field label="Exchange rate to base (optional)" name="fxRate" type="number" help="Leave empty to use the configured rate. Required if none is configured for a foreign currency." />
        </FormGrid></Card>
        <Card title={t("Attributable expenses (added to acquisition cost)")}><FormGrid cols={3}>
          <Field label="Transportation" name="transportCost" type="number" min={0} /><Field label="Loading" name="loadingCost" type="number" min={0} /><Field label="Unloading" name="unloadingCost" type="number" min={0} />
          <Field label="Commission" name="commission" type="number" min={0} /><Field label="Other expenses" name="otherCosts" type="number" min={0} />
        </FormGrid><div className="mt-4"><PurchaseCalc /></div></Card>
        <Card title={t("Payment (optional)")}><FormGrid cols={3}>
          <Field label="Initial payment (purchase currency)" name="initialPayment" type="number" min={0} /><Field label="Payment method" name="paymentMethod" type="select" required defaultValue="cash" options={["cash", "bank_transfer", "cheque", "other"]} />
          <Field label="Notes" name="notes" type="textarea" span={3} />
        </FormGrid></Card>
      </ActionForm>
    </>
  );
}
