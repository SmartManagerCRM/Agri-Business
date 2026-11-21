"use client";
import { useEffect, useRef, useState } from "react";
import { useT } from "./I18nProvider";

/** Live purchase total preview. Reads sibling inputs of the enclosing form by name. */
export function PurchaseCalc() {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [v, setV] = useState({ product: 0, exp: 0, total: 0, perKg: 0, cur: "" });
  useEffect(() => {
    const form = ref.current?.closest("form");
    if (!form) return;
    const calc = () => {
      const g = (n: string) => parseFloat((form.elements.namedItem(n) as HTMLInputElement | null)?.value || "0") || 0;
      const sv = (n: string) => (form.elements.namedItem(n) as HTMLInputElement | null)?.value ?? "";
      const qtyKg = g("quantity") * (sv("qtyUnit") === "ton" ? 1000 : 1);
      const priceKg = g("price") / (sv("priceUnit") === "ton" ? 1000 : 1);
      const product = qtyKg * priceKg;
      const exp = g("transportCost") + g("loadingCost") + g("unloadingCost") + g("commission") + g("otherCosts");
      setV({ product, exp, total: product + exp, perKg: qtyKg > 0 ? (product + exp) / qtyKg : 0, cur: sv("currency") });
    };
    form.addEventListener("input", calc); calc();
    return () => form.removeEventListener("input", calc);
  }, []);
  const f = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
  return (
    <div ref={ref} className="grid grid-cols-2 gap-3 rounded-lg bg-brand-50 p-3 text-sm sm:grid-cols-4">
      <div><div className="text-xs text-slate-500">{t("Product amount")}</div><b>{f(v.product)} {v.cur}</b></div>
      <div><div className="text-xs text-slate-500">{t("Expenses")}</div><b>{f(v.exp)} {v.cur}</b></div>
      <div><div className="text-xs text-slate-500">{t("Total")}</div><b className="text-brand-800">{f(v.total)} {v.cur}</b></div>
      <div><div className="text-xs text-slate-500">{t("Cost / kg (before rejects)")}</div><b>{f(v.perKg)} {v.cur}</b></div>
    </div>
  );
}
