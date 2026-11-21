"use server";
import { cookies } from "next/headers";
import { isLang } from "@/lib/i18n";

export async function setLanguage(lang: string) {
  if (!isLang(lang)) return;
  (await cookies()).set("sm_lang", lang, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
}
