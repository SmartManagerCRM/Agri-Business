import { ActionForm } from "./ActionForm";
import { Field, FormGrid, type Opt } from "./Fields";
import { ENTITIES, loadOptions, type Entity } from "@/lib/entities";
import { saveEntityAction } from "@/app/actions/data";
import { tenantRun, type Session } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";

export async function EntityForm({ s, entity, row, defaults }: { s: Session; entity: Entity; row?: Record<string, unknown> | null; defaults?: Record<string, string> }) {
  const t = await getT();
  const opts: Record<string, Opt[]> = {};
  await tenantRun(s, async (tx, ctx) => {
    for (const f of entity.fields) if (f.source) opts[f.name] = await loadOptions(tx, ctx, f.source);
  });
  return (
    <ActionForm action={saveEntityAction} submit="Save">
      <input type="hidden" name="__entity" value={entity.key} />
      {row?.id ? <input type="hidden" name="__id" value={String(row.id)} /> : null}
      <FormGrid>
        {entity.fields.map((f) => {
          const dv = row ? row[f.name] : defaults?.[f.name] ?? f.default;
          if (f.type === "multi") {
            const sel = new Set(((row?.[f.name] as string[] | undefined) ?? []) as string[]);
            return (
              <div key={f.name} className={f.span ? "sm:col-span-2" : ""}>
                <span className="label">{t(f.label)}</span>
                <div className="flex flex-wrap gap-3 rounded-lg border border-slate-200 p-2">
                  {(opts[f.name] ?? []).length === 0 && <span className="text-xs text-slate-400">—</span>}
                  {(opts[f.name] ?? []).map((o) => <label key={o.value} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name={f.name} value={o.value} defaultChecked={sel.has(o.value)} className="rounded border-slate-300 text-brand-600" />{o.label}</label>)}
                </div>
              </div>
            );
          }
          if (f.type === "image") {
            return (
              <div key={f.name} className={f.span ? "sm:col-span-2" : ""}>
                <span className="label">{t(f.label)}</span>
                {typeof dv === "string" && dv && /* eslint-disable-next-line @next/next/no-img-element */ <img src={dv} alt="" className="mb-2 h-24 w-24 rounded-lg border object-cover" />}
                <input type="file" name={f.name} accept="image/png,image/jpeg,image/webp" className="input" />
              </div>
            );
          }
          return <Field key={f.name} label={f.label} name={f.name} type={f.type} required={f.required} options={f.source ? opts[f.name] : f.options} step={f.step} min={f.min} max={f.max} help={f.help} span={f.span}
            defaultValue={f.type === "checkbox" ? (dv as boolean | undefined) ?? false : dv === null || dv === undefined ? undefined : f.type === "date" && dv instanceof Date ? dv.toISOString().slice(0, 10) : (dv as string | number)} />;
        })}
      </FormGrid>
    </ActionForm>
  );
}
export { ENTITIES };
