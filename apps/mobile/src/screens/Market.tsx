import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Target, TrendingDown, TrendingUp, Trash2 } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney, fmtPct } from '../lib/format';
import { dateToMs, moneyToM, msToDate, num, today } from '../lib/units';
import { AddBar, Badge, Card, DangerButton, Empty, ErrorNote, Field, Form, IconButton, ListItem, OutcomeBanner, Select, Sheet, Spinner, Tabs, type FieldDef } from '../ui/kit';
import { LineChart } from '../ui/charts';

const CURS = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
/** Market prices are ONLY what you enter here (no automatic feeds, nothing invented). */
export function Market() {
  const { t } = useTranslation(); const [tab, setTab] = useState<'prices' | 'sim' | 'targets'>('prices');
  return <div className="space-y-3"><Tabs tabs={[{ id: 'prices', label: t('mkt.prices') }, { id: 'sim', label: t('mkt.simulator') }, { id: 'targets', label: t('mkt.targets') }]} value={tab} onChange={setTab} />{tab === 'prices' ? <Prices /> : tab === 'sim' ? <Simulator /> : <Targets />}</div>;
}

function Prices() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const ov = useGet<any[]>('/v1/market/overview'); const prods = useOptions('/v1/products', (p) => p.name); const grades = useOptions('/v1/grades', (g) => g.name, (g) => g.name);
  const base = useGet<any>('/v1/settings').data?.base_currency ?? 'TND'; const [add, setAdd] = useState(false); const [hist, setHist] = useState<any | null>(null); const [pts, setPts] = useState<any[]>([]); const [edit, setEdit] = useState<any | null>(null);
  async function open(r: any) { setHist(r); setPts(await call(`/v1/market/history?productId=${r.product_id}${r.grade ? `&grade=${r.grade}` : ''}`)); }
  const priceFields: FieldDef[] = [{ name: 'product', label: t('f.product'), type: 'select', options: prods.options, req: true }, { name: 'grade', label: t('f.grade'), type: 'select', options: [{ value: '', label: t('mkt.anyGrade') }, ...grades.options], half: true }, { name: 'market', label: t('mkt.market'), req: true, half: true }, { name: 'country', label: t('f.country'), half: true }, { name: 'date', label: t('f.date'), type: 'date', half: true },
    { name: 'wholesale', label: t('mkt.wholesale'), type: 'number', half: true }, { name: 'retail', label: t('mkt.retail'), type: 'number', half: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURS, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base }, { name: 'source', label: t('mkt.source') }, { name: 'notes', label: t('f.notes') }];
  async function openEdit(id: string) { const rows = await call<any[]>('/v1/market-prices'); const r = rows.find((x) => x.id === id); if (r) { op.reset(); setEdit(r); } }
  async function saveEdit(v: Record<string, string>) {
    const w = v.wholesale ? moneyToM(v.wholesale) : null, rt = v.retail ? moneyToM(v.retail) : null; if (w === null && rt === null) return;
    const o = await op.run('crud.update', { entity: 'market-prices', id: edit.id, data: { product_id: v.product, grade: v.grade || null, market: v.market, country: v.country || null, wholesale_millimes: w, retail_millimes: rt, currency: v.currency, fx_rate: v.currency === base ? 1 : num(v.fx), price_date: dateToMs(v.date), source: v.source || null, notes: v.notes || null } });
    if (o.state === 'confirmed') { await ov.reload(); setEdit(null); setHist(null); }
  }
  async function delPrice() { const o = await op.run('crud.delete', { entity: 'market-prices', id: edit.id }); if (o.state === 'confirmed') { await ov.reload(); setEdit(null); setHist(null); } }
  async function save(v: Record<string, string>) {
    const w = v.wholesale ? moneyToM(v.wholesale) : undefined, rt = v.retail ? moneyToM(v.retail) : undefined; if (w === undefined && rt === undefined) return;
    const o = await op.run('crud.create', { entity: 'market-prices', data: { id: crypto.randomUUID(), product_id: v.product, grade: v.grade || undefined, market: v.market, country: v.country || undefined, wholesale_millimes: w, retail_millimes: rt, currency: v.currency, fx_rate: v.currency === base ? 1 : num(v.fx), price_date: dateToMs(v.date), source: v.source || undefined, notes: v.notes || undefined } });
    if (o.state === 'confirmed') { await ov.reload(); setAdd(false); }
  }
  return (
    <div className="space-y-3">
      <AddBar onClick={() => { op.reset(); setAdd(true); }}>{t('mkt.addPrice')}</AddBar>
      {ov.loading && !ov.data ? <Spinner /> : (ov.data ?? []).length === 0 ? <Empty icon={TrendingUp}>{t('mkt.noPrices')}</Empty> : <ul className="space-y-2.5">{(ov.data ?? []).map((r, i) => <li key={i}><ListItem icon={r.trend_per_day_millimes !== null && r.trend_per_day_millimes < 0 ? TrendingDown : TrendingUp} tone={r.trend_per_day_millimes !== null && r.trend_per_day_millimes < 0 ? 'rose' : 'green'} onClick={() => open(r)}
        title={<span className="flex items-center justify-between gap-2"><span>{r.product_name}{r.grade ? ` · ${r.grade}` : ''}</span><span className="text-lg tabular-nums text-forest">{fmtMoney(r.price_per_kg_millimes, lang)}</span></span>}
        subtitle={`${r.market} · ${fmtDate(r.price_date, lang)}`} meta={r.trend_per_day_millimes !== null ? <span className={r.trend_per_day_millimes >= 0 ? 'text-leaf' : 'text-danger'}>{fmtMoney(Math.round(r.trend_per_day_millimes), lang)}/{t('dashboard.day')}</span> : t('mkt.noTrend')} /></li>)}</ul>}
      {add && <Sheet title={t('mkt.addPrice')} onClose={() => setAdd(false)}><Form fields={priceFields} initial={{ date: today(), currency: base }} submit={t('common.save')} busy={op.busy} onSubmit={save} extra={<><p className="text-xs text-muted">{t('mkt.priceHint')}</p><OutcomeBanner o={op.outcome} /></>} /></Sheet>}
      {edit && <Sheet title={t('common.edit')} onClose={() => setEdit(null)}><Form fields={priceFields} initial={{ product: edit.product_id, grade: edit.grade ?? '', market: edit.market, country: edit.country ?? '', date: msToDate(Number(edit.price_date)), wholesale: edit.wholesale_millimes ? String(Number(edit.wholesale_millimes) / 1000) : '', retail: edit.retail_millimes ? String(Number(edit.retail_millimes) / 1000) : '', currency: edit.currency, fx: String(edit.fx_rate ?? 1), source: edit.source ?? '', notes: edit.notes ?? '' }} submit={t('common.save')} busy={op.busy} onSubmit={saveEdit} extra={<OutcomeBanner o={op.outcome} />} />
        <div className="mt-3"><DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={delPrice}>{t('common.remove')}</DangerButton></div></Sheet>}
      {hist && <Sheet title={`${hist.product_name} · ${hist.market}`} onClose={() => setHist(null)}><div className="space-y-3">
        <Card><LineChart label={t('mkt.wholesale')} points={pts.filter((p) => p.wholesale_millimes > 0).map((p) => ({ x: fmtDate(p.price_date, lang), y: p.wholesale_millimes }))} fmt={(n) => fmtMoney(n, lang)} />{pts.length < 2 && <Empty>{t('mkt.needTwo')}</Empty>}</Card>
        {pts.slice().reverse().map((p) => <div key={p.id} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 ring-1 ring-forest/[.04]"><div className="min-w-0 flex-1 text-sm"><div className="font-semibold tabular-nums">{fmtMoney(p.wholesale_millimes || p.retail_millimes, lang)}</div><div className="truncate text-xs text-muted">{fmtDate(p.price_date, lang)} · {p.market}{p.source ? ` · ${p.source}` : ''}</div></div><IconButton icon={Pencil} label={t('common.edit')} onClick={() => openEdit(p.id)} /></div>)}</div></Sheet>}
    </div>
  );
}

/** What-if profitability. Everything is a FORECAST; edit any number to test a scenario. */
function Simulator() {
  const { t } = useTranslation(); const lang = useLang(); const prods = useOptions('/v1/products', (p) => p.name); const [pid, setPid] = useState(''); const product = pid || prods.options[0]?.value || '';
  const [f, setF] = useState({ purchase: '', acq: '', storageDays: '30', proc: '', pack: '', loss: '', market: '', target: '' });
  const q = new URLSearchParams({ productId: product, storageDays: f.storageDays || '30' }); const add = (k: string, v: string, mul = 1000) => { const n = num(v); if (Number.isFinite(n)) q.set(k, String(Math.round(n * mul))); };
  add('purchasePerKg', f.purchase); add('acquisitionPerKg', f.acq); add('processingPerKg', f.proc); add('packagingPerKg', f.pack); add('marketPerKg', f.market); add('targetPerKg', f.target); if (Number.isFinite(num(f.loss))) q.set('expectedLossPct', String(num(f.loss)));
  const sim = useGet<any>(product ? `/v1/market/simulate?${q}` : null, [q.toString()]); const r = sim.data; const M = (n: number | null | undefined) => (n === null || n === undefined ? '—' : fmtMoney(n, lang));
  const F = (k: keyof typeof f, label: string, hint?: string) => <Field label={label} inputMode="decimal" value={f[k]} hint={hint} onChange={(e) => setF({ ...f, [k]: e.target.value })} />;
  return (
    <div className="space-y-3"><Select label={t('f.product')} value={product} onChange={(e) => setPid(e.target.value)} options={prods.options} />
      <Card className="space-y-3"><p className="text-xs text-muted">{t('mkt.simHint')}</p><div className="grid grid-cols-2 gap-3">{F('purchase', t('mkt.purchasePerKg'), t('mkt.blankStock'))}{F('acq', t('mkt.acqPerKg'))}{F('storageDays', t('mkt.storageDays'))}{F('proc', t('mkt.procPerKg'))}{F('pack', t('mkt.packPerKg'))}{F('loss', t('mkt.expectedLoss'))}{F('market', t('mkt.marketPrice'), t('mkt.blankLatest'))}{F('target', t('mkt.targetPrice'))}</div></Card>
      {sim.error && !r && <ErrorNote>{t(`errors.${sim.error}`, { defaultValue: t('mkt.noBasis') })}</ErrorNote>}
      {r && <Card className="space-y-2"><div className="flex items-center justify-between"><h3 className="font-semibold">{t('mkt.result')}</h3><Badge tone="warn">{t('common.forecast')}</Badge></div>
        <Line k={t('mkt.totalCost')} v={`${M(r.total_cost_per_kg)}/${t('common.kg')}`} /><Line k={t('mkt.minPrice')} v={`${M(r.minimum_profitable_price_per_kg)}/${t('common.kg')}`} bold />
        {r.market ? <><Line k={t('mkt.marketPrice')} v={`${M(r.market.price_per_kg)}/${t('common.kg')}`} /><Line k={t('mkt.margin')} v={`${M(r.margin_per_kg)}/${t('common.kg')} (${fmtPct(r.margin_pct, lang)})`} bold tone={r.margin_per_kg < 0 ? 'bad' : 'ok'} />{r.projected_profit !== null && r.stock_g > 0 && <Line k={`${t('mkt.projected')} (${fmtKg(r.stock_g, lang)} ${t('common.kg')})`} v={M(r.projected_profit)} />}</> : <p className="text-sm text-muted">{t('mkt.noMarket')}</p>}
        {r.target && <Line k={t('mkt.targetPrice')} v={r.target.reaches_minimum ? t('mkt.targetOk') : t('mkt.targetLow', { gap: M(-r.target.margin_per_kg) })} tone={r.target.reaches_minimum ? 'ok' : 'bad'} />}</Card>}
    </div>
  );
}
const Line = ({ k, v, bold = false, tone }: { k: string; v: string; bold?: boolean; tone?: 'ok' | 'bad' }) => <div className="flex items-baseline justify-between gap-3 text-sm"><span className="text-muted">{k}</span><span className={`tabular-nums ${bold ? 'font-semibold' : ''} ${tone === 'bad' ? 'text-danger' : tone === 'ok' ? 'text-leaf' : 'text-forest'}`}>{v}</span></div>;

function Targets() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const list = useGet<any[]>('/v1/price-targets'); const prods = useOptions('/v1/products', (p) => p.name); const [sheet, setSheet] = useState<null | { row?: any }>(null);
  const name = (id: string) => prods.rows.find((p) => p.id === id)?.name ?? id;
  const fields: FieldDef[] = [{ name: 'product', label: t('f.product'), type: 'select', options: prods.options, req: true }, { name: 'target', label: t('mkt.targetPrice'), type: 'number', req: true }];
  async function save(v: Record<string, string>) {
    const data = { product_id: v.product, target_millimes: moneyToM(v.target) };
    const o = sheet?.row ? await op.run('crud.update', { entity: 'price-targets', id: sheet.row.id, data }) : await op.run('crud.create', { entity: 'price-targets', data: { id: crypto.randomUUID(), ...data } });
    if (o.state === 'confirmed') { await list.reload(); setSheet(null); }
  }
  async function del() { const o = await op.run('crud.delete', { entity: 'price-targets', id: sheet!.row.id }); if (o.state === 'confirmed') { await list.reload(); setSheet(null); } }
  return (
    <div className="space-y-3"><p className="text-xs text-muted">{t('mkt.targetsHint')}</p><AddBar onClick={() => { op.reset(); setSheet({}); }}>{t('mkt.addTarget')}</AddBar>
      {(list.data ?? []).length === 0 ? <Empty icon={Target}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{(list.data ?? []).map((x) => <li key={x.id}><ListItem icon={Target} tone="gold" onClick={() => { op.reset(); setSheet({ row: x }); }} title={`${name(x.product_id)}${x.grade ? ` · ${x.grade}` : ''}`} trailing={fmtMoney(x.target_millimes, lang)} /></li>)}</ul>}
      {sheet && <Sheet title={sheet.row ? t('common.edit') : t('mkt.addTarget')} onClose={() => setSheet(null)}><Form fields={fields} initial={sheet.row ? { product: sheet.row.product_id, target: String(Number(sheet.row.target_millimes) / 1000) } : {}} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={save} />
        {sheet.row && <div className="mt-3"><DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={del}>{t('common.remove')}</DangerButton></div>}</Sheet>}
    </div>
  );
}
