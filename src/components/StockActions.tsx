import { Card } from "./ui";
import { ActionForm } from "./ActionForm";
import { Field, FormGrid } from "./Fields";
import { can, tenantRun, type Session } from "@/lib/auth";
import { loadBalances, loadPlacements } from "@/lib/placements";
import { adjustAction, storeStockAction, withdrawAction, writeOffAction } from "@/app/actions/stock";
import { getT } from "@/lib/i18n/server";

/** Inventory operation forms: store/transfer, record loss, withdraw, adjust. Every operation is ledger-recorded and needs a reason where it removes stock. */
export async function StockActions({ s, lotId }: { s: Session; lotId?: string }) {
  const t = await getT();
  if (!can(s, "inventory.manage")) return null;
  const { bal, places } = await tenantRun(s, async (tx, ctx) => ({ bal: await loadBalances(tx, ctx, { lotId }), places: await loadPlacements(tx, ctx) }));
  const raw = bal.filter((b) => b.kind === "raw");
  const loose = raw.filter((b) => !b.crateId);
  const opts = (rows: typeof bal) => rows.map((b) => ({ value: b.id, label: b.label }));
  if (!bal.length) return null;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {loose.length > 0 && (
        <Card title={t("Store / transfer stock")}>
          <ActionForm action={storeStockAction} submit="Move" resetOnSuccess>
            <FormGrid><Field label="Stock" name="balanceId" type="select" required options={opts(loose)} span={2} /><Field label="Weight (kg)" name="kg" type="number" required min={0} /><Field label="Destination" name="to" type="select" required options={places.filter((p) => true)} /><Field label="Note" name="reason" span={2} /></FormGrid>
          </ActionForm>
          <p className="mt-2 text-xs text-slate-500">{t("Stock inside crates is moved by transferring the crate.")}</p>
        </Card>
      )}
      <Card title={t("Record loss / damage")}>
        <ActionForm action={writeOffAction} submit="Record loss" resetOnSuccess>
          <FormGrid><Field label="Stock" name="balanceId" type="select" required options={opts(bal)} span={2} /><Field label="Weight (kg)" name="kg" type="number" required min={0} /><Field label="Type" name="type" type="select" required options={[{ value: "loss", label: "Loss / spoilage" }, { value: "damage", label: "Damage" }]} /><Field label="Reason" name="reason" required span={2} /></FormGrid>
        </ActionForm>
      </Card>
      <Card title={t("Manual withdrawal")}>
        <ActionForm action={withdrawAction} submit="Withdraw" resetOnSuccess>
          <FormGrid><Field label="Stock" name="balanceId" type="select" required options={opts(bal)} span={2} /><Field label="Weight (kg)" name="kg" type="number" required min={0} /><Field label="Reason" name="reason" required /></FormGrid>
        </ActionForm>
      </Card>
      {can(s, "inventory.adjust") && (
        <Card title={t("Inventory count adjustment")}>
          <ActionForm action={adjustAction} submit="Adjust" resetOnSuccess>
            <FormGrid><Field label="Stock" name="balanceId" type="select" required options={opts(raw)} span={2} /><Field label="Counted quantity (kg)" name="newQtyKg" type="number" required min={0} /><Field label="Reason" name="reason" required /></FormGrid>
          </ActionForm>
          <p className="mt-2 text-xs text-slate-500">{t("Adjustments are written to the ledger and audit log — never silent.")}</p>
        </Card>
      )}
    </div>
  );
}
