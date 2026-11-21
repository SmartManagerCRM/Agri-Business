"use client";
import { useState } from "react";
import { profitCalc } from "@/lib/profit";
import { useT } from "./I18nProvider";

type Init = { purchasePrice?: number; acquisitionExpenses?: number; storageExpenses?: number; processingExpenses?: number; packagingExpenses?: number; sellingPrice?: number };
export function ProfitCalculator({ init, currency }: { init: Init; currency: string }) {
  const t = useT();
  const [v, setV] = useState({ purchasePrice: init.purchasePrice ?? 0, acquisitionExpenses: init.acquisitionExpenses ?? 0, storageExpenses: init.storageExpenses ?? 0, processingExpenses: init.processingExpenses ?? 0, packagingExpenses: init.packagingExpenses ?? 0, sellingPrice: init.sellingPrice ?? 0, targetMarginPct: 10, lossPct: 0 });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: parseFloat(e.target.value) || 0 });
  const r = profitCalc(v);
  const F = (k: keyof typeof v, label: string) => (
    <div><label className="label">{t(label)}</label><input type="number" step="any" min={0} value={v[k]} onChange={set(k)} className="input tabular-nums" /></div>
  );
  const f = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="grid grid-cols-2 gap-3">
        {F("purchasePrice", "Purchase price / kg")}{F("acquisitionExpenses", "Acquisition expenses / kg")}{F("storageExpenses", "Storage expenses / kg")}{F("processingExpenses", "Processing expenses / kg")}{F("packagingExpenses", "Packaging expenses / kg")}{F("sellingPrice", "Selling price / kg")}{F("lossPct", "Expected shrinkage / loss %")}{F("targetMarginPct", "Target margin %")}
      </div>
      <div className="space-y-2 rounded-xl bg-brand-50 p-4 text-sm">
        <Row k={t("Total cost / kg")} v={`${f(r.totalCost)} ${currency}`} />
        <Row k={t("Margin / kg")} v={`${f(r.margin)} ${currency} (${r.marginPct}%)`} tone={r.margin >= 0 ? "good" : "bad"} />
        <Row k={t("Minimum profitable selling price")} v={`${f(r.minProfitablePrice)} ${currency}`} strong />
        <Row k={t("Minimum price with target margin")} v={`${f(r.minPriceWithTarget)} ${currency}`} strong />
        <p className="pt-2 text-xs text-slate-500">{t("Calculator results are estimates based on the figures you enter.")}</p>
      </div>
    </div>
  );
}
function Row({ k, v, tone, strong }: { k: string; v: string; tone?: "good" | "bad"; strong?: boolean }) {
  return <div className="flex justify-between gap-3 border-b border-brand-100 pb-1"><span className="text-slate-600">{k}</span><span className={`tabular-nums ${strong ? "font-bold" : "font-medium"} ${tone === "good" ? "text-brand-700" : tone === "bad" ? "text-red-600" : ""}`}>{v}</span></div>;
}
