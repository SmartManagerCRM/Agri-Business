import { en } from "./en";
import { fr } from "./fr";
import { ar } from "./ar";

export const LANGS = [{ code: "en", name: "English", dir: "ltr" }, { code: "fr", name: "Français", dir: "ltr" }, { code: "ar", name: "العربية", dir: "rtl" }] as const;
export type Lang = (typeof LANGS)[number]["code"];
export const isLang = (x: unknown): x is Lang => LANGS.some((l) => l.code === x);
export const dirOf = (l: string) => (l === "ar" ? "rtl" : "ltr");

/** Dictionaries are keyed by the English source string, so untranslated strings gracefully fall back to English. */
export const DICTS: Record<Lang, Record<string, string>> = { en, fr, ar };

export function translate(lang: string, key: string, vars?: Record<string, string | number>): string {
  const d = DICTS[isLang(lang) ? lang : "en"];
  let s = d[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
