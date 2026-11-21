import { getT } from "@/lib/i18n/server";
import { logoutAction } from "@/app/actions/auth";
export default async function Blocked({ searchParams }: { searchParams: Promise<{ reason?: string }> }) {
  const t = await getT();
  const { reason } = await searchParams;
  return (
    <div className="m-auto mt-24 max-w-md rounded-xl border bg-white p-8 text-center shadow-sm">
      <div className="text-4xl">🔒</div>
      <h1 className="mt-3 text-xl font-bold">{reason === "trial_expired" ? t("Your free trial has ended") : t("Account suspended")}</h1>
      <p className="mt-2 text-sm text-slate-600">{reason === "trial_expired" ? t("Your data is safe. Contact the platform administrator to activate a subscription.") : t("This workspace is currently suspended. Contact the platform administrator.")}</p>
      <form action={logoutAction} className="mt-5"><button className="btn-primary">{t("Sign out")}</button></form>
    </div>
  );
}
