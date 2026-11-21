import { withBypass } from "@/db";
import { requireSuperAdmin } from "@/lib/auth";
import { PageHeader, Card } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { savePlatformSettingsAction } from "@/app/actions/admin";
import { platformSettings } from "@/db/schema";

export const dynamic = "force-dynamic";
export default async function PlatformSettings() {
  await requireSuperAdmin();
  const rows = await withBypass((tx) => tx.select().from(platformSettings));
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, string | boolean>;
  return (<><PageHeader title="Platform configuration" /><Card><ActionForm action={savePlatformSettingsAction} submit="Save"><FormGrid><Field label="Platform name" name="platformName" required defaultValue={(s.platformName as string) ?? "SmartManager Agri-Business"} /><Field label="Support e-mail" name="supportEmail" type="email" defaultValue={s.supportEmail as string} /><Field label="Allow new company registrations" name="registrationOpen" type="checkbox" defaultValue={s.registrationOpen === undefined ? true : (s.registrationOpen as boolean)} /><Field label="Announcement (shown to platform staff)" name="announcement" defaultValue={s.announcement as string} span={2} /></FormGrid></ActionForm></Card></>);
}
