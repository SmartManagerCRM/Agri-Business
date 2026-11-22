import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, TrendingDown, TrendingUp } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney, fmtPct } from '../lib/format';
import { dateToMs, moneyToM, num, today } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Field, Form, OutcomeBanner, Select, Sheet, Spinner, Tabs } from '../ui/kit';
import { LineChart } from '../ui/charts';

const CURS = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
/** Market prices are ONLY what you enter here (no automatic feeds, nothing invented). */
export function Market() {
  const { t } = useTranslation(); const [tab, setTab] = useState<'prices' | 'sim' | 'targets'>('prices');
  return <div className="space-y-3"><Tabs tabs={[{ id: 'prices', label: t('mkt.prices') }, { id: 'sim', label: t('mkt.simulator') }, { id: 'targets', label: t('mkt.targets') }]} value={tab} onChange={setTab} />{tab === 'prices' ? <Prices /> : tab === 'sim' ? <Simulator /> : <Targets />}</div>;
}

function Prices() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const ov = useGet<any[]>('/v1/market/overview'); const prods = useOptions('/v1/products', (p) => p.name); const grades = useOptions('/v1/grades', (g) => g.name, (g) => g.name);
  const base = useGet<any>('/v1/settings').data?.base_currency ?? 'TND'; const [add, setAdd] = useState(false); const [hist, setHist] = useState<any | null>(null); const [pts, setPts] = useState<any[]>([]);
  async function open(r: any) { setHist(r); setPts(await call(`/v1/market/history?productId=${r.product_id}${r.grade ? `&grade=${r.grade}` : ''}`)); }
  async function save(v: Record<string, string>) {
    const w = v.wholesale ? moneyToM(v.wholesale) : undefined, rt = v.retail ? moneyToM(v.retail) : undefined; if (w === undefined && rt === undefined) return;
    const o = await op.run('crud.create', { entity: 'market-prices', data: { id: crypto.randomUUID(), product_id: v.product, grade: v.grade || undefined, market: v.market, country: v.country || undefined, wholesale_millimes: w, retail_millimes: rt, currency: v.currency, fx_rate: v.currency === base ? 1 : num(v.fx), price_date: dateToMs(v.date), source: v.source || undefined, notes: v.notes || undefined } });
    if (o.state === 'confirmed') { await ov.reload(); setAdd(false); }
  }
  return (
    <div className="space-y-3">
      <Button className="flex w-full items-center justify-center gap-2" onClick={() => { op.reset(); setAdd(true); }}><Plus size={18} aria-hidden />{t('mkt.addPrice')}</Button>
      {ov.loading && !ov.data ? <Spinner /> : (ov.data ?? []).length === 0 ? <Empty>{t('mkt.noPrices')}</Empty> : <ul className="space-y-2">{(ov.data ?? []).map((r, i) => <li key={i}><button className="w-full text-start" onClick={() => open(r)}><Card className="space-y-1">
        <div className="flex items-center justify-between"><span className="font-semibold">{r.product_name}{r.grade ? ` · ${r.grade}` : ''}</span><span className="text-lg font-semibold tabular-nums text-forest">{fmtMoney(r.price_per_kg_millimes, lang)}</span></div>
        <div className="flex items-center justify-between text-xs text-muted"><span>{r.market} · {fmtDate(r.price_date, lang)}</span>{r.trend_per_day_millimes !== null ? <span className={`flex items-center gap-1 ${r.trend_per_day_millimes >= 0 ? 'text-leaf' : 'text-danger'}`}>{r.trend_per_day_millimes >= 0 ? <TrendingUp size={14} aria-hidden /> : <TrendingDown size={14} aria-hidden />}{fmtMoney(Math.round(r.trend_per_day_millimes), lang)}/{t('dashboard.day')}</span> : <span>{t('mkt.noTrend')}</span>}</div>
      </Card></button></li>)}</ul>}
      {add && <Sheet title={t('mkt.addPrice')} onClose={() => setAdd(false)}><Form fields={[{ name: 'product', label: t('f.product'), type: 'select', options: prods.options, req: true }, { name: 'grade', label: t('f.grade'), type: 'select', options: [{ value: '', label: t('mkt.anyGrade') }, ...grades.options], half: true }, { name: 'market', label: t('mkt.market'), req: true, half: true }, { name: 'country', label: t('f.country'), half: true }, { name: 'date', label: t('f.date'), type: 'date', half: true },
        { name: 'wholesale', label: t('mkt.wholesale'), type: 'number', half: true }, { name: 'retail', label: t('mkt.retail'), type: 'number', half: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURS, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base }, { name: 'source', label: t('mkt.source') }, { name: 'notes', label: t('f.notes') }]}
        initial={{ date: today(), currency: base }} submit={t('common.save')} busy={op.busy} onSubmit={save} extra={<><p className="text-xs text-muted">{t('mkt.priceHint')}</p><OutcomeBanner o={op.outcome} /></>} /></Sheet>}
      {hist && <Sheet title={`${hist.product_name} · ${hist.market}`} onClose={() => setHist(null)}><div className="space-y-3">
        <Card><LineChart label={t('mkt.wholesale')} points={pts.filter((p) => p.wholesale_millimes > 0).map((p) => ({ x: fmtDate(p.price_date, lang), y: p.wholesale_millimes }))} fmt={(n) => fmtMoney(n, lang)} />{pts.length < 2 && <Empty>{t('mkt.needTwo')}</Empty>}</Card>
        {pts.slice().reverse().map((p) => <div key={p.id} className="flex justify-between text-sm"><span>{fmtDate(p.price_date, lang)} · {p.market}{p.source ? ` · ${p.source}` : ''}</span><span className="tabular-nums">{fmtMoney(p.wholesale_millimes || p.retail_millimes, lang)}</span></div>)}</div></Sheet>}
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
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const list = useGet<any[]>('/v1/price-targets'); const prods = useOptions('/v1/products', (p) => p.name); const [add, setAdd] = useState(false);
  const name = (id: string) => prods.rows.find((p) => p.id === id)?.name ?? id;
  return (
    <div className="space-y-3"><p className="text-xs text-muted">{t('mkt.targetsHint')}</p><Button className="flex w-full items-center justify-center gap-2" onClick={() => { op.reset(); setAdd(true); }}><Plus size={18} aria-hidden />{t('mkt.addTarget')}</Button>
      {(list.data ?? []).length === 0 ? <Empty>{t('common.none')}</Empty> : (list.data ?? []).map((x) => <Card key={x.id} className="flex items-center justify-between"><span className="font-medium">{name(x.product_id)}{x.grade ? ` · ${x.grade}` : ''}</span><span className="flex items-center gap-3"><b className="tabular-nums">{fmtMoney(x.target_millimes, lang)}</b><button className="text-xs font-semibold text-danger" onClick={async () => { await op.run('crud.delete', { entity: 'price-targets', id: x.id }); await list.reload(); }}>{t('common.delete')}</button></span></Card>)}
      {add && <Sheet title={t('mkt.addTarget')} onClose={() => setAdd(false)}><Form fields={[{ name: 'product', label: t('f.product'), type: 'select', options: prods.options, req: true }, { name: 'target', label: t('mkt.targetPrice'), type: 'number', req: true }]} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={async (v) => { const o = await op.run('crud.create', { entity: 'price-targets', data: { id: crypto.randomUUID(), product_id: v.product, target_millimes: moneyToM(v.target) } }); if (o.state === 'confirmed') { await list.reload(); setAdd(false); } }} /></Sheet>}
    </div>
  );
}
