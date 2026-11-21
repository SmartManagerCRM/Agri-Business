"use client";
import { useMemo, useState } from "react";
import { useT } from "./I18nProvider";

type Opt = { value: string; label: string };
type Line = { productId: string; gradeId: string; packagingFormatId: string; quantity: string; unitPrice: string };
const empty = (): Line => ({ productId: "", gradeId: "", packagingFormatId: "", quantity: "", unitPrice: "" });

/** Editable sales lines; serialises to a hidden JSON input named `lines`. */
export function OrderLines({ products, grades, formats }: { products: Opt[]; grades: Opt[]; formats: Opt[] }) {
  const t = useT();
  const [lines, setLines] = useState<Line[]>([empty()]);
  const upd = (i: number, k: keyof Line, v: string) => setLines((l) => l.map((x, n) => (n === i ? { ...x, [k]: v } : x)));
  const json = useMemo(() => JSON.stringify(lines.filter((l) => l.productId && l.quantity).map((l) => ({ productId: l.productId, gradeId: l.gradeId || null, packagingFormatId: l.packagingFormatId || null, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice || 0) }))), [lines]);
  const subtotal = lines.reduce((a, l) => a + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0);
  return (
    <div>
      <input type="hidden" name="lines" value={json} />
      <div className="space-y-2">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 p-2 sm:grid-cols-12">
            <select value={l.productId} onChange={(e) => upd(i, "productId", e.target.value)} className="input sm:col-span-3"><option value="">{t("Product")}…</option>{products.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <select value={l.gradeId} onChange={(e) => upd(i, "gradeId", e.target.value)} className="input sm:col-span-2"><option value="">{t("Any grade")}</option>{grades.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <select value={l.packagingFormatId} onChange={(e) => upd(i, "packagingFormatId", e.target.value)} className="input sm:col-span-2"><option value="">{t("Loose (kg)")}</option>{formats.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
            <input type="number" min={0} step="any" placeholder={l.packagingFormatId ? t("Units") : t("Kg")} value={l.quantity} onChange={(e) => upd(i, "quantity", e.target.value)} className="input sm:col-span-2" />
            <input type="number" min={0} step="any" placeholder={l.packagingFormatId ? t("Price / unit") : t("Price / kg")} value={l.unitPrice} onChange={(e) => upd(i, "unitPrice", e.target.value)} className="input sm:col-span-2" />
            <button type="button" onClick={() => setLines((x) => (x.length > 1 ? x.filter((_, n) => n !== i) : x))} className="btn-ghost btn-sm sm:col-span-1" aria-label="remove">✕</button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex items-center justify-between"><button type="button" onClick={() => setLines((l) => [...l, empty()])} className="btn-ghost btn-sm">+ {t("Add line")}</button><div className="text-sm">{t("Subtotal")}: <b>{subtotal.toLocaleString("en-US", { maximumFractionDigits: 3 })}</b></div></div>
    </div>
  );
}
