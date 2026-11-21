import { asc } from "drizzle-orm";
import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card, Alert } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { plans } from "@/db/schema";
import { savePlanAction } from "@/app/actions/admin";
import { ALL_FEATURES, FEATURE_LABELS } from "@/lib/permissions";
import { ensureDefaultPlans } from "@/services/tenants";
import { CURRENCIES } from "@/lib/money";

export const dynamic = "force-dynamic";
function PlanForm({ p }: { p?: typeof plans.$inferSelect }) {
  return (
    <ActionForm action={savePlanAction} submit={p ? "Save plan" : "Create plan"} resetOnSuccess={!p}>
      {p && <input type="hidden" name="id" value={p.id} />}
      <FormGrid cols={3}>
        <Field label="Code" name="code" required defaultValue={p?.code} placeholder="starter" /><Field label="Name" name="name" required defaultValue={p?.name} /><Field label="Sort order" name="sortOrder" type="number" defaultValue={p?.sortOrder ?? 0} />
        <Field label="Monthly price" name="priceMonthly" type="number" required min={0} defaultValue={p?.priceMonthly ?? 0} /><Field label="Yearly price" name="priceYearly" type="number" required min={0} defaultValue={p?.priceYearly ?? 0} /><Field label="Currency" name="currency" type="select" required defaultValue={p?.currency ?? "USD"} options={[...CURRENCIES]} />
        <Field label="Trial days" name="trialDays" type="number" required min={0} defaultValue={p?.trialDays ?? 14} />
        <Field label="Max users (empty = unlimited)" name="maxUsers" type="number" min={0} defaultValue={p?.limits.maxUsers ?? undefined} /><Field label="Max warehouses" name="maxWarehouses" type="number" min={0} defaultValue={p?.limits.maxWarehouses ?? undefined} />
        <Field label="Max products" name="maxProducts" type="number" min={0} defaultValue={p?.limits.maxProducts ?? undefined} /><Field label="Max branches" name="maxBranches" type="number" min={0} defaultValue={p?.limits.maxBranches ?? undefined} /><Field label="Active (offered to new subscribers)" name="active" type="checkbox" defaultValue={p?.active ?? true} />
        <Field label="Description" name="description" defaultValue={p?.description} span={3} />
      </FormGrid>
      <div className="mt-3"><span className="label">Features</span><div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{ALL_FEATURES.map((f) => <label key={f} className="flex items-center gap-2 text-sm"><input type="checkbox" name="features" value={f} defaultChecked={p?.features.includes(f)} className="rounded" />{FEATURE_LABELS[f]}</label>)}</div></div>
    </ActionForm>
  );
}
export default async function PlansPage() {
  await requireSuperAdmin();
  const list = await withBypass(async (tx) => { await ensureDefaultPlans(tx); return tx.select().from(plans).orderBy(asc(plans.sortOrder)); });
  return (
    <>
      <PageHeader title="Subscription plans" subtitle="All prices, trial lengths, limits and features are configurable — nothing is hard-coded." />
      <div className="mb-4"><Alert tone="info">Limits are enforced for users and warehouses; features gate modules (crates, packaging/processing, financial analytics, AI assistant…). Changes apply immediately to subscribers on the plan.</Alert></div>
      <div className="space-y-4">{list.map((p) => <Card key={p.id} title={`${p.name} — ${p.priceMonthly} ${p.currency}/mo`}><PlanForm p={p} /></Card>)}<Card title="Create a custom plan"><PlanForm /></Card></div>
    </>
  );
}
