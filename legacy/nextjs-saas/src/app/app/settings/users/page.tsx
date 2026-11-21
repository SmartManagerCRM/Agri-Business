import { asc, eq } from "drizzle-orm";
import { requireModule, tenantRun } from "@/lib/auth";
import { PageHeader, Card, Badge } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { roles, users } from "@/db/schema";
import { createUserAction, saveRoleAction, updateUserAction } from "@/app/actions/settings";
import { ALL_PERMISSIONS, MODULES, SPECIAL_PERMISSIONS } from "@/lib/permissions";
import { fmtDateTime } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function UsersPage() {
  const s = await requireModule("users"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => ({ us: await tx.select().from(users).where(eq(users.tenantId, ctx.tenantId)).orderBy(asc(users.name)), rs: await tx.select().from(roles).where(eq(roles.tenantId, ctx.tenantId)).orderBy(asc(roles.name)) }));
  const roleOpts = d.rs.map((r) => ({ value: r.key, label: r.name }));
  const canManage = s.perms.has("users.manage") || s.perms.has("*");
  return (
    <>
      <PageHeader title="Users & roles" back={{ href: "/app/settings", label: "Company settings" }} subtitle={t("Roles define default permissions; grant extra permissions per user or create custom roles.")} />
      <div className="space-y-4">
        {d.us.map((u) => (
          <Card key={u.id} title={<span>{u.name} <span className="text-xs font-normal text-slate-500">{u.email}</span> {!u.active && <Badge tone="red">{t("disabled")}</Badge>}</span>}>
            <div className="mb-2 text-xs text-slate-500">{t("Last sign-in")}: {fmtDateTime(u.lastLoginAt)}</div>
            {canManage ? (
              <ActionForm action={updateUserAction} submit="Save user">
                <input type="hidden" name="userId" value={u.id} />
                <FormGrid cols={3}><Field label="Role" name="roleKey" type="select" required defaultValue={u.roleKey} options={roleOpts} /><Field label="Active" name="active" type="checkbox" defaultValue={u.active} /><Field label="Reset password (optional)" name="newPassword" type="password" autoComplete="new-password" /></FormGrid>
                <details className="mt-3"><summary className="cursor-pointer text-sm text-brand-700">{t("Extra permissions")}</summary>
                  <div className="mt-2 grid grid-cols-2 gap-1 sm:grid-cols-4">{ALL_PERMISSIONS.map((p) => <label key={p} className="flex items-center gap-1.5 text-xs"><input type="checkbox" name="extra" value={p} defaultChecked={u.extraPermissions.includes(p)} className="rounded" />{p}</label>)}</div></details>
              </ActionForm>) : null}
          </Card>))}
        {canManage && (
          <Card title={t("Add a user")}><ActionForm action={createUserAction} submit="Create user" resetOnSuccess><FormGrid cols={3}><Field label="Name" name="name" required /><Field label="Email" name="email" type="email" required /><Field label="Initial password" name="password" type="password" required autoComplete="new-password" help="Min. 10 characters, letters and digits." /><Field label="Role" name="roleKey" type="select" required options={roleOpts} /><Field label="Language" name="language" type="select" required defaultValue="en" options={[{ value: "en", label: "English" }, { value: "fr", label: "Français" }, { value: "ar", label: "العربية" }]} /></FormGrid></ActionForm></Card>)}
        <Card title={t("Roles")}>
          <div className="mb-3 flex flex-wrap gap-2">{d.rs.map((r) => <Badge key={r.id} tone={r.isSystem ? "green" : "orange"}>{r.name} ({r.permissions.length})</Badge>)}</div>
          {canManage && (<ActionForm action={saveRoleAction} submit="Save role">
            <FormGrid cols={2}><Field label="Role key (existing key edits that role)" name="key" required placeholder="night_supervisor" /><Field label="Display name" name="name" required /></FormGrid>
            <div className="mt-3 overflow-x-auto"><table className="text-xs"><thead><tr><th className="pe-4 text-start">{t("Module")}</th><th className="px-2">{t("view")}</th><th className="px-2">{t("manage")}</th></tr></thead><tbody>
              {MODULES.map((m) => <tr key={m}><td className="pe-4 py-0.5">{m}</td><td className="text-center"><input type="checkbox" name="permissions" value={`${m}.view`} /></td><td className="text-center"><input type="checkbox" name="permissions" value={`${m}.manage`} /></td></tr>)}
              <tr><td colSpan={3} className="pt-2">{SPECIAL_PERMISSIONS.map((p) => <label key={p} className="me-3 inline-flex items-center gap-1"><input type="checkbox" name="permissions" value={p} />{p}</label>)}</td></tr></tbody></table></div>
          </ActionForm>)}
        </Card>
      </div>
    </>
  );
}
