import { notFound } from "next/navigation";
import { desc } from "drizzle-orm";
import * as S from "@/db/schema";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { ENTITIES, loadOptions, type EntityField } from "@/lib/entities";
import { Card, DataTable, LinkButton, PageHeader, StatusBadge, type Col } from "@/components/ui";
import { fmtDate, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import { MODULE_FEATURE } from "@/lib/permissions";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";
const DETAIL: Record<string, (id: string) => string> = { suppliers: (id) => `/app/suppliers/${id}`, customers: (id) => `/app/customers/${id}`, "cold-rooms": (id) => `/app/warehouses/${id}` };

export default async function EntityList({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: Promise<{ q?: string }> }) {
  const { entity } = await params; const { q } = await searchParams;
  const ent = ENTITIES[entity]; if (!ent) notFound();
  const s = await requireModule(ent.module);
  if (ent.feature && !s.features.has(ent.feature)) redirect(`/app/upgrade?feature=${ent.feature}`);
  void MODULE_FEATURE;
  const t = await getT();
  const table = (S as unknown as Record<string, typeof S.products>)[ent.table];
  const { rows, optMaps } = await tenantRun(s, async (tx, ctx) => {
    const rows = (await tx.select().from(table).orderBy(desc("createdAt" in table ? (table as typeof S.products).createdAt : (table as typeof S.products).id)).limit(1000)) as unknown as Record<string, unknown>[];
    const optMaps: Record<string, Map<string, string>> = {};
    for (const f of ent.fields) if (f.source && f.list) optMaps[f.name] = new Map((await loadOptions(tx, ctx, f.source)).map((o) => [o.value, o.label]));
    return { rows, optMaps };
  });
  const filtered = q ? rows.filter((r) => ent.searchKeys.some((k) => String(r[k] ?? "").toLowerCase().includes(q.toLowerCase()))) : rows;
  const render = (f: EntityField) => (r: Record<string, unknown>) => {
    const v = r[f.name];
    if (v === null || v === undefined || v === "") return "—";
    if (f.source && optMaps[f.name]) return optMaps[f.name].get(String(v)) ?? "—";
    switch (f.render) {
      case "money": return fmtMoney(Number(v));
      case "kg": return fmtKg(Number(v));
      case "date": return fmtDate(v as string);
      case "bool": return v ? "✓" : "—";
      case "number": return Number(v).toLocaleString("en-US", { maximumFractionDigits: 4 });
      case "badge": return <StatusBadge value={String(v)} />;
      default: return String(v);
    }
  };
  const cols: Col<Record<string, unknown>>[] = ent.fields.filter((f) => f.list).map((f) => ({ key: f.name, label: f.label, render: render(f), align: f.render === "money" || f.render === "kg" || f.render === "number" ? "end" : "start" }));
  const canWrite = can(s, `${ent.module}.manage`);
  const hrefOf = (r: Record<string, unknown>) => (DETAIL[ent.key]?.(String(r.id)) ?? (ent.immutable ? "#" : `/app/data/${ent.key}/${r.id}`));
  return (
    <>
      <PageHeader title={ent.title} subtitle={ent.help ? t(ent.help) : undefined} actions={<>
        <form className="flex gap-2"><input name="q" defaultValue={q} placeholder={t("Search…")} className="input !w-44" /></form>
        {ent.link && <LinkButton href={ent.link.href} variant="ghost">{t(ent.link.label)}</LinkButton>}
        {canWrite && <LinkButton href={`/app/data/${ent.key}/new`}>+ {t(ent.singular)}</LinkButton>}</>} />
      <Card pad={false}><DataTable cols={cols} rows={filtered} rowHref={ent.immutable ? undefined : hrefOf} /></Card>
    </>
  );
}
