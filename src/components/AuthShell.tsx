import { LangSwitch } from "@/components/LangSwitch";
import { getT } from "@/lib/i18n/server";

export default async function AuthShell({ children }: { children: React.ReactNode }) {
  const t = await getT();
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between bg-gradient-to-br from-brand-900 via-brand-800 to-brand-600 p-10 text-white lg:flex">
        <div className="flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-500 text-2xl font-black">S</div><span className="text-xl font-bold">SmartManager Agri-Business</span></div>
        <div>
          <h2 className="max-w-md text-3xl font-bold leading-tight">{t("The digital operating system for agricultural trading and cold storage.")}</h2>
          <p className="mt-4 max-w-md text-brand-100">{t("Purchase → Reception → Quality → Storage → Processing → Packaging → Sales → Profit. Every kilo, crate and dinar traced.")}</p>
        </div>
        <p className="text-sm text-brand-200">© SmartManager</p>
      </div>
      <div className="flex flex-col p-6 sm:p-10">
        <div className="mb-6 flex justify-end"><LangSwitch /></div>
        <div className="m-auto w-full max-w-md">{children}</div>
      </div>
    </div>
  );
}
