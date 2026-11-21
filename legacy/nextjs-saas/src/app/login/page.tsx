import Link from "next/link";
import AuthShell from "@/components/AuthShell";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/Fields";
import { loginAction } from "@/app/actions/auth";
import { getT } from "@/lib/i18n/server";

export const metadata = { title: "Sign in" };
export default async function LoginPage() {
  const t = await getT();
  return (
    <AuthShell><div>
      <h1 className="text-2xl font-bold text-brand-900">{t("Sign in")}</h1>
      <p className="mb-6 mt-1 text-sm text-slate-500">{t("Access your SmartManager workspace.")}</p>
      <ActionForm action={loginAction} submit="Sign in" className="space-y-4">
        <Field label="Email" name="email" type="email" required autoComplete="email" />
        <Field label="Password" name="password" type="password" required autoComplete="current-password" />
      </ActionForm>
      <p className="mt-6 text-sm text-slate-600">{t("New company?")} <Link href="/register" className="font-semibold text-brand-700 hover:underline">{t("Start your free trial")}</Link></p>
    </div></AuthShell>
  );
}
