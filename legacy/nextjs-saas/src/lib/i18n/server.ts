import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { getSession } from "@/lib/auth";
import { isLang, translate, type Lang } from "./index";

export const getLang = cache(async (): Promise<Lang> => {
  const c = (await cookies()).get("sm_lang")?.value;
  if (isLang(c)) return c;
  const s = await getSession();
  return isLang(s?.lang) ? s!.lang : "en";
});

export async function getT() {
  const lang = await getLang();
  return (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars);
}
