import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Search } from 'lucide-react';
import { useGet } from '../api/data';
import { useOp } from '../lib/hooks';
import { num } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Form, OutcomeBanner, Sheet, Spinner, type FieldDef } from '../ui/kit';

const STORAGE = ['refrigerated', 'frozen', 'controlled_atmosphere', 'ambient'];
/** Product catalogue. Storage conditions are configured per product — nothing is assumed to be freezable. */
export function Products() {
  const { t } = useTranslation(); const op = useOp(); const list = useGet<any[]>('/v1/products'); const [sheet, setSheet] = useState<null | { row?: any }>(null); const [q, setQ] = useState('');
  const fields: FieldDef[] = [
    { name: 'name', label: t('f.name'), req: true }, { name: 'sku', label: t('f.sku'), req: true, half: true }, { name: 'category', label: t('f.category'), half: true }, { name: 'variety', label: t('f.variety'), half: true }, { name: 'origin', label: t('f.origin'), half: true },
    { name: 'unit', label: t('f.unit'), half: true, hint: t('f.unitHint') }, { name: 'storage_type', label: t('products.storage'), type: 'select', options: STORAGE.map((s) => ({ value: s, label: t(`products.${s}`) })), half: true },
    { name: 'temp_min_c', label: t('products.tmin'), type: 'number', half: true }, { name: 'temp_max_c', label: t('products.tmax'), type: 'number', half: true }, { name: 'humidity_min', label: t('wh.hmin'), type: 'number', half: true }, { name: 'humidity_max', label: t('wh.hmax'), type: 'number', half: true },
    { name: 'max_storage_days', label: t('products.days'), type: 'number', hint: t('products.daysHint') }, { name: 'notes', label: t('f.notes'), type: 'textarea' },
  ];
  async function save(v: Record<string, string>) {
    const data: Record<string, unknown> = {}; const numeric = ['temp_min_c', 'temp_max_c', 'humidity_min', 'humidity_max', 'max_storage_days'];
    for (const f of fields) { const x = (v[f.name] ?? '').trim(); if (x === '') { if (sheet?.row && sheet.row[f.name] != null && f.name !== 'storage_type') data[f.name] = null; } else data[f.name] = numeric.includes(f.name) ? num(x) : x; }
    const o = sheet?.row ? await op.run('crud.update', { entity: 'products', id: sheet.row.id, data }) : await op.run('crud.create', { entity: 'products', data: { id: crypto.randomUUID(), ...data } });
    if (o.state !== 'failed') { await list.reload(); if (o.state === 'confirmed') setSheet(null); }
  }
  const rows = (list.data ?? []).filter((p) => !q || `${p.name} ${p.sku} ${p.variety ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-3">
      <div className="relative"><Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden /><input aria-label={t('common.search')} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} className="min-h-12 w-full rounded-xl border border-fresh/40 bg-white ps-9 pe-4" /></div>
      <Button onClick={() => { op.reset(); setSheet({}); }} className="flex w-full items-center justify-center gap-2"><Plus size={18} aria-hidden />{t('products.add')}</Button>
      {list.error && !list.data && <ErrorNote>{t(`errors.${list.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
      {list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty>{t('common.none')}</Empty> : <ul className="space-y-2">{rows.map((p) => <li key={p.id}><button className="w-full text-start" onClick={() => { op.reset(); setSheet({ row: p }); }}><Card className="flex items-center justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{p.name}{p.variety ? ` · ${p.variety}` : ''}</div><div className="truncate text-xs text-muted">{p.sku}{p.origin ? ` · ${p.origin}` : ''}{p.temp_min_c != null ? ` · ${p.temp_min_c}…${p.temp_max_c ?? '?'}°C` : ''}</div></div><Badge tone="ok">{t(`products.${p.storage_type}`)}</Badge></Card></button></li>)}</ul>}
      {sheet && <Sheet title={sheet.row ? sheet.row.name : t('products.add')} onClose={() => setSheet(null)}>
        <Form fields={fields} initial={sheet.row ? Object.fromEntries(Object.entries(sheet.row).map(([k, v]) => [k, v == null ? '' : String(v)])) : { storage_type: 'refrigerated', unit: 'kg' }} submit={t('common.save')} onSubmit={save} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} />
        {sheet.row && <Button variant="danger" className="mt-3 w-full" onClick={async () => { if (!confirm(t('common.confirmArchive'))) return; const o = await op.run('crud.delete', { entity: 'products', id: sheet.row.id }); if (o.state === 'confirmed') { await list.reload(); setSheet(null); } }}>{t('common.archive')}</Button>}
      </Sheet>}
    </div>
  );
}
