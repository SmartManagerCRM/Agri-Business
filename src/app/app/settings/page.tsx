import Link from "next/link";
import { requireModule, can } from "@/lib/auth";
import { PageHeader, Card, KV, Badge, LinkButton } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { saveCompanyAction } from "@/app/actions/settings";
import { CURRENCIES, fmtDate } from "@/lib/money";
import { FEATURE_LABELS } from "@/lib/permissions";
import { getT } from "@/lib/i18n/server";

export default async function SettingsPage() {
  const s = await requireModule("settings"); const t = await getT(); const tn = s.tenant!; const b = tn.branding ?? {};
  const w = can(s, "settings.manage");
  return (
    <>
      <PageHeader title="Company settings" actions={<><LinkButton href="/app/settings/users" variant="ghost">{t("Users & roles")}</LinkButton>{can(s, "audit.view") && <LinkButton href="/app/settings/audit" variant="ghost">{t("Audit log")}</LinkButton>}<LinkButton href="/app/settings/support" variant="ghost">{t("Support")}</LinkButton></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Card title={t("Company, branding & preferences")}>
            {w ? (
              <ActionForm action={saveCompanyAction} submit="Save settings">
                <FormGrid>
                  <Field label="Workspace name" name="name" required defaultValue={tn.name} /><Field label="Company name on documents" name="companyName" defaultValue={b.companyName} />
                  <Field label="Address" name="address" defaultValue={b.address} span={2} /><Field label="Phone" name="phone" type="tel" defaultValue={b.phone} /><Field label="Email" name="email" type="email" defaultValue={b.email} />
                  <Field label="Tax ID" name="taxId" defaultValue={b.taxId} /><Field label="Brand color" name="primaryColor" type="color" defaultValue={b.primaryColor ?? "#1b4a25"} />
                  <div className="sm:col-span-2"><label className="label">{t("Logo")}</label>{b.logoUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={b.logoUrl} alt="" className="mb-2 h-14" />}<input type="file" name="logo" accept="image/png,image/jpeg,image/webp" className="input" /></div>
                  <Field label="Document footer" name="footer" defaultValue={b.footer} span={2} />
                  <Field label="Default language" name="defaultLanguage" type="select" required defaultValue={tn.defaultLanguage} options={[{ value: "en", label: "English" }, { value: "fr", label: "Français" }, { value: "ar", label: "العربية" }]} />
                  <Field label="Base currency" name="baseCurrency" type="select" required defaultValue={tn.baseCurrency} options={[...CURRENCIES]} help="Cannot be changed after the first transaction." />
                  <Field label="Stock allocation strategy" name="allocationStrategy" type="select" required defaultValue={tn.allocationStrategy} options={[{ value: "FIFO", label: "FIFO — oldest stock first" }, { value: "FEFO", label: "FEFO — earliest storage deadline first" }]} help="Used for automatic picking in processing, packaging and sales dispatch." />
                  <Field label="Default storage cost / kg / day" name="defaultStorageCostKgDay" type="number" min={0} step="0.0001" defaultValue={tn.defaultStorageCostKgDay} help="Used when a cold room has no cost configured." />
                </FormGrid>
              </ActionForm>
            ) : <p className="text-sm text-slate-500">{t("You can view but not change settings.")}</p>}
          </Card>
        </div>
        <Card title={t("Subscription")}>
          <KV items={[[t("Plan"), s.plan?.name], [t("Status"), <Badge key="s" tone={tn.status === "active" ? "green" : tn.status === "trial" ? "yellow" : "red"}>{t(tn.status)}</Badge>], [t("Trial ends"), tn.trialEndsAt ? fmtDate(tn.trialEndsAt) : "—"], [t("Max users"), s.plan?.limits.maxUsers ?? t("unlimited")], [t("Max warehouses"), s.plan?.limits.maxWarehouses ?? t("unlimited")]]} />
          <div className="mt-3 flex flex-wrap gap-1">{[...s.features].map((f) => <Badge key={f} tone="green">{t(FEATURE_LABELS[f] ?? f)}</Badge>)}</div>
          <p className="mt-3 text-xs text-slate-500">{t("To change your plan, contact the platform administrator or open a support ticket.")}</p>
          <div className="mt-3 text-xs"><Link className="text-brand-700 underline" href="/app/catalog">{t("Catalog settings")}</Link></div>
        </Card>
      </div>
    </>
  );
}
