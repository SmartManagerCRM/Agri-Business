import Link from "next/link";
import AuthShell from "@/components/AuthShell";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/Fields";
import { registerAction } from "@/app/actions/auth";
import { getT } from "@/lib/i18n/server";
import { withBypass } from "@/db";
import { plans } from "@/db/schema";
import { eq, asc } from "drizzle-orm";
import { ensureDefaultPlans } from "@/services/tenants";
import { CURRENCIES } from "@/lib/money";

export const metadata = { title: "Create account" };
export const dynamic = "force-dynamic";
export default async function RegisterPage() {
  const t = await getT();
  const list = await withBypass(async (tx) => { await ensureDefaultPlans(tx); return tx.select().from(plans).where(eq(plans.active, true)).orderBy(asc(plans.sortOrder)); });
  return (
    <AuthShell><div>
      <h1 className="text-2xl font-bold text-brand-900">{t("Start your free trial")}</h1>
      <p className="mb-6 mt-1 text-sm text-slate-500">{t("Create your company workspace. No credit card required.")}</p>
      <ActionForm action={registerAction} submit="Create workspace" className="space-y-4">
        <Field label="Company name" name="companyName" required />
        <Field label="Your name" name="ownerName" required />
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required help="At least 10 characters, with letters and digits." autoComplete="new-password" />
        <div className="grid grid-cols-2 gap-4">
          <Field label="Language" name="language" type="select" required defaultValue="en" options={[{ value: "en", label: "English" }, { value: "fr", label: "Français" }, { value: "ar", label: "العربية" }]} />
          <Field label="Base currency" name="currency" type="select" required defaultValue="TND" options={[...CURRENCIES]} />
        </div>
        <Field label="Plan to trial" name="planCode" type="select" required defaultValue="professional" options={list.map((p) => ({ value: p.code, label: `${p.name} (${p.trialDays} d)` }))} />
      </ActionForm>
      <p className="mt-6 text-sm text-slate-600">{t("Already have an account?")} <Link href="/login" className="font-semibold text-brand-700 hover:underline">{t("Sign in")}</Link></p>
    </div></AuthShell>
  );
}
