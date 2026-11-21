"use client";
import { useRouter } from "next/navigation";
import { useLang } from "./I18nProvider";
import { setLanguage } from "@/app/actions/lang";

export function LangSwitch() {
  const lang = useLang();
  const router = useRouter();
  return (
    <select aria-label="Language" value={lang} onChange={async (e) => { await setLanguage(e.target.value); router.refresh(); }} className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs">
      <option value="en">EN</option><option value="fr">FR</option><option value="ar">عربي</option>
    </select>
  );
}
