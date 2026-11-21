import type { ReactNode } from "react";
import clsx from "clsx";
import { getT } from "@/lib/i18n/server";

export type Opt = { value: string; label: string };
interface FieldProps {
  label: string; name: string; type?: "text" | "number" | "date" | "email" | "tel" | "password" | "textarea" | "select" | "checkbox" | "file" | "datetime-local" | "hidden" | "color";
  required?: boolean; defaultValue?: string | number | boolean | null; options?: Opt[] | readonly string[]; step?: string | number; min?: string | number; max?: string | number;
  placeholder?: string; help?: string; rows?: number; span?: 1 | 2 | 3; empty?: string; autoComplete?: string; accept?: string; capture?: boolean; multiple?: boolean; readOnly?: boolean;
}

export async function Field(p: FieldProps) {
  const t = await getT();
  const type = p.type ?? "text";
  const opts: Opt[] = (p.options ?? []).map((o) => (typeof o === "string" ? { value: o, label: o } : o));
  const dv = p.defaultValue === null || p.defaultValue === undefined ? undefined : p.defaultValue;
  if (type === "hidden") return <input type="hidden" name={p.name} defaultValue={String(dv ?? "")} />;
  const span = p.span === 2 ? "sm:col-span-2" : p.span === 3 ? "sm:col-span-2 lg:col-span-3" : "";
  if (type === "checkbox") {
    return (
      <div className={clsx("flex items-center gap-2 pt-5", span)}>
        <input id={p.name} type="checkbox" name={p.name} defaultChecked={!!dv} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
        <label htmlFor={p.name} className="text-sm text-slate-700">{t(p.label)}</label>
      </div>
    );
  }
  return (
    <div className={span}>
      <label htmlFor={p.name} className="label">{t(p.label)}{p.required && <span className="text-red-500"> *</span>}</label>
      {type === "textarea" ? (
        <textarea id={p.name} name={p.name} rows={p.rows ?? 3} defaultValue={dv as string} placeholder={p.placeholder} className="input" />
      ) : type === "select" ? (
        <select id={p.name} name={p.name} defaultValue={dv === undefined ? "" : String(dv)} required={p.required} className="input">
          {(!p.required || dv === undefined) && <option value="">{p.empty ? t(p.empty) : "—"}</option>}
          {opts.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
        </select>
      ) : (
        <input id={p.name} name={p.name} type={type} step={p.step ?? (type === "number" ? "any" : undefined)} min={p.min} max={p.max} required={p.required} readOnly={p.readOnly} autoComplete={p.autoComplete}
          defaultValue={dv as string} placeholder={p.placeholder} accept={p.accept} capture={p.capture ? "environment" : undefined} multiple={p.multiple} className={clsx("input", type === "number" && "tabular-nums")} />
      )}
      {p.help && <p className="mt-1 text-xs text-slate-500">{t(p.help)}</p>}
    </div>
  );
}

export function FormGrid({ children, cols = 2 }: { children: ReactNode; cols?: 1 | 2 | 3 }) {
  return <div className={clsx("grid grid-cols-1 gap-4", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-2 lg:grid-cols-3")}>{children}</div>;
}
