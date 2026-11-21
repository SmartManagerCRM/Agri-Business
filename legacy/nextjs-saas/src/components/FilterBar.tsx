import { Field } from "./Fields";
import type { Opt } from "./Fields";
import { getT } from "@/lib/i18n/server";

export type FilterDef = { name: string; label: string; type?: "select" | "date" | "text"; options?: Opt[] | string[]; };
export async function FilterBar({ filters, values, extra }: { filters: FilterDef[]; values: Record<string, string | undefined>; extra?: React.ReactNode }) {
  const t = await getT();
  return (
    <form className="no-print mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-[var(--line)] bg-white p-3">
      {filters.map((f) => <div key={f.name} className="min-w-[140px] flex-1"><Field label={f.label} name={f.name} type={f.type ?? "select"} options={f.options} defaultValue={values[f.name]} empty="All" /></div>)}
      <button className="btn-primary">{t("Filter")}</button>
      <a href="?" className="btn-ghost">{t("Reset")}</a>
      {extra}
    </form>
  );
}
