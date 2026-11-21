"use client";
import { createContext, useContext } from "react";

const Ctx = createContext<{ lang: string; dict: Record<string, string> }>({ lang: "en", dict: {} });
export function I18nProvider({ lang, dict, children }: { lang: string; dict: Record<string, string>; children: React.ReactNode }) {
  return <Ctx.Provider value={{ lang, dict }}>{children}</Ctx.Provider>;
}
export function useT() {
  const { dict } = useContext(Ctx);
  return (key: string, vars?: Record<string, string | number>) => {
    let s = dict[key] ?? key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
    return s;
  };
}
export const useLang = () => useContext(Ctx).lang;
