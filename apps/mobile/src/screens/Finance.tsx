import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { useGet } from '../api/data';
import { useLang, useOp, useNav } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { DAY, dateToMs, moneyToM, num, today } from '../lib/units';
import { Badge, Button, Card, Empty, Form, OutcomeBanner, Select, Sheet, Spinner, Tabs } from '../ui/kit';
import { Row } from './Purchases';

const CURS = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
const CATS = ['transport', 'storage', 'electricity', 'labor', 'packaging', 'maintenance', 'other'];
type Tab = 'summary' | 'owed' | 'expenses' | 'profit' | 'rates';
export function Finance() {
  const { t } = useTranslation(); const [tab, setTab] = useState<Tab>('summary');
  return <div className="space-y-3"><Tabs tabs={[{ id: 'summary', label: t('fin.summary') }, { id: 'owed', label: t('fin.apAr') }, { id: 'expenses', label: t('fin.expenses') }, { id: 'profit', label: t('fin.profitability') }, { id: 'rates', label: t('fin.rates') }]} value={tab} onChange={setTab} />
    {tab === 'summary' ? <Summary /> : tab === 'owed' ? <Owed /> : tab === 'expenses' ? <Expenses /> : tab === 'profit' ? <Profit /> : <Rates />}</div>;
}
const PERIOD = (p: string) => { const now = Date.now(), d = new Date(); return { from: p === 'month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : p === 'quarter' ? now - 90 * DAY : p === 'year' ? now - 365 * DAY : 0, to: now }; };
function Summary() {
  const { t } = useTranslation(); const lang = useLang(); const [p, setP] = useState('year'); const r = PERIOD(p); const s = useGet<any>(`/v1/finance/summary?from=${r.from}&to=${r.to}`, [p]); const M = (n: number) => fmtMoney(n, lang);
  if (!s.data) return <Spinner />; const x = s.data;
  return (
    <div className="space-y-3"><Select label={t('dashboard.period')} value={p} onChange={(e) => setP(e.target.value)} options={['month', 'quarter', 'year', 'all'].map((k) => ({ value: k, label: t(`dashboard.p_${k}`) }))} />
      <Card className="space-y-1.5"><div className="flex items-center justify-between"><h3 className="font-semibold">{t('fin.profitTitle')}</h3><Badge tone="ok">{t('common.actual')}</Badge></div><p className="text-xs text-muted">{t('fin.profitNote')}</p>
        <Row k={t('fin.revenue')} v={M(x.profit.revenue)} /><Row k={t('fin.cogs')} v={`−${M(x.profit.costOfGoodsSold)}`} /><Row k={t('dashboard.grossProfit')} v={M(x.profit.grossProfit)} bold /><Row k={t('dashboard.opex')} v={`−${M(x.profit.operatingExpenses)}`} /><Row k={t('dashboard.netResult')} v={M(x.profit.netOperatingResult)} bold /></Card>
      <Card className="space-y-1.5"><div className="flex items-center justify-between"><h3 className="font-semibold">{t('fin.cashTitle')}</h3><Badge tone="ok">{t('common.actual')}</Badge></div><p className="text-xs text-muted">{t('fin.cashNote')}</p>
        <Row k={t('fin.receipts')} v={M(x.cash.customerReceipts)} /><Row k={t('fin.supplierPaid')} v={`−${M(x.cash.supplierPayments)}`} /><Row k={t('fin.purchaseExp')} v={`−${M(x.cash.purchaseExpenses)}`} /><Row k={t('fin.production')} v={`−${M(x.cash.processingCosts + x.cash.packagingCosts)}`} /><Row k={t('dashboard.opex')} v={`−${M(x.cash.operatingExpenses)}`} /><Row k={t('dashboard.cashFlow')} v={M(x.cash.netCashFlow)} bold /></Card>
      <div className="grid grid-cols-2 gap-2"><Card className="!p-3"><div className="text-xs text-muted">{t('dashboard.payable')}</div><div className="font-semibold tabular-nums">{M(x.payables)}</div></Card><Card className="!p-3"><div className="text-xs text-muted">{t('dashboard.receivable')}</div><div className="font-semibold tabular-nums">{M(x.receivables)}</div></Card></div>
      {x.profit.expensesByCategory.length > 0 && <Card className="space-y-1">{x.profit.expensesByCategory.map((e: any) => <Row key={e.category} k={t(`exp.${e.category}`)} v={M(e.amount)} />)}</Card>}
    </div>
  );
}
function Owed() {
  const { t } = useTranslation(); const lang = useLang(); const ap = useGet<any>('/v1/finance/payables'); const ar = useGet<any>('/v1/finance/receivables'); const now = Date.now();
  const due = (ms: number) => (ms < now ? <Badge tone="bad">{t('fin.overdue')}</Badge> : <Badge>{fmtDate(ms, lang)}</Badge>);
  return (
    <div className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.payable')}: {fmtMoney(ap.data?.total ?? 0, lang)}</h3>{(ap.data?.items ?? []).length ? ap.data.items.map((i: any) => <Card key={i.lot_id} className="space-y-0.5"><div className="flex justify-between"><span className="font-medium">{i.lot_number} · {i.supplier_name || '—'}</span>{due(i.due_at)}</div><div className="text-sm tabular-nums text-danger">{fmtMoney(i.outstanding, lang)}</div></Card>) : <Empty>{t('common.none')}</Empty>}
      <h3 className="text-sm font-semibold">{t('dashboard.receivable')}: {fmtMoney(ar.data?.total ?? 0, lang)}</h3>{(ar.data?.items ?? []).length ? ar.data.items.map((i: any) => <Card key={i.order_id} className="space-y-0.5"><div className="flex justify-between"><span className="font-medium">{i.order_no} · {i.customer_name}</span>{due(i.due_at)}</div><div className="text-sm tabular-nums text-danger">{fmtMoney(i.outstanding, lang)}</div></Card>) : <Empty>{t('common.none')}</Empty>}
      {(ar.data?.advances ?? 0) > 0 && <p className="text-xs text-muted">{t('fin.advances')}: {fmtMoney(ar.data.advances, lang)}</p>}</div>
  );
}
function Expenses() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const list = useGet<any[]>('/v1/expenses'); const base = useGet<any>('/v1/settings').data?.base_currency ?? 'TND'; const [add, setAdd] = useState(false);
  return (
    <div className="space-y-3"><Button className="flex w-full items-center justify-center gap-2" onClick={() => { op.reset(); setAdd(true); }}><Plus size={18} aria-hidden />{t('fin.addExpense')}</Button>
      {list.loading && !list.data ? <Spinner /> : (list.data ?? []).length === 0 ? <Empty>{t('common.none')}</Empty> : <ul className="space-y-2">{(list.data ?? []).map((e) => <li key={e.id}><Card className="flex items-center justify-between gap-2"><div className="min-w-0"><div className="font-medium">{t(`exp.${e.category}`)}</div><div className="truncate text-xs text-muted">{fmtDate(Number(e.incurred_at), lang)}{e.description ? ` · ${e.description}` : ''}</div></div><div className="text-end"><div className="font-semibold tabular-nums">{fmtMoney(Number(e.amount_millimes), lang)}</div>{e.currency !== base && <div className="text-xs text-muted">{fmtMoney(Number(e.orig_amount_millimes), lang, e.currency)}</div>}</div></Card></li>)}</ul>}
      {add && <Sheet title={t('fin.addExpense')} onClose={() => setAdd(false)}><Form fields={[{ name: 'category', label: t('fin.category'), type: 'select', options: CATS.map((c) => ({ value: c, label: t(`exp.${c}`) })) }, { name: 'amount', label: t('f.amount'), type: 'number', req: true, half: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURS, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', show: (v) => v.currency !== base }, { name: 'date', label: t('f.date'), type: 'date' }, { name: 'description', label: t('f.notes') }]}
        initial={{ currency: base, date: today() }} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={async (v) => { const o = await op.run('crud.create', { entity: 'expenses', data: { id: crypto.randomUUID(), category: v.category, orig_amount_millimes: moneyToM(v.amount), currency: v.currency, fx_rate: v.currency === base ? 1 : num(v.fx), incurred_at: dateToMs(v.date), description: v.description || undefined } }); if (o.state === 'confirmed') { await list.reload(); setAdd(false); } }} /></Sheet>}
    </div>
  );
}
function Profit() {
  const { t } = useTranslation(); const lang = useLang(); const [lvl, setLvl] = useState<'product' | 'lot' | 'company'>('product'); const d = useGet<any>(`/v1/finance/profitability?level=${lvl}`, [lvl]); const M = (n: number | null) => (n === null || n === undefined ? '—' : fmtMoney(n, lang));
  const rows: any[] = d.data ? (Array.isArray(d.data.rows) ? d.data.rows : [d.data.rows]) : [];
  return (
    <div className="space-y-3"><Tabs tabs={[{ id: 'product', label: t('fin.byProduct') }, { id: 'lot', label: t('fin.byLot') }, { id: 'company', label: t('fin.company') }]} value={lvl} onChange={setLvl} />
      {!d.data ? <Spinner /> : rows.length === 0 ? <Empty>{t('common.none')}</Empty> : rows.map((r, i) => <Card key={i} className="space-y-1.5"><div className="font-semibold">{r.lot_number ? `${r.lot_number} · ${r.product_name}` : r.product_name ?? t('fin.company')}</div>
        <Row k={t('fin.soldKg')} v={`${fmtKg(r.sold_g, lang)} ${t('common.kg')}`} /><Row k={t('fin.salesValue')} v={M(r.sales_value)} /><Row k={t('fin.cogs')} v={M(r.cost_of_goods_sold)} /><Row k={t('dashboard.grossProfit')} v={M(r.realized_gross_profit)} bold />{r.realized_margin_per_kg !== null && <Row k={t('fin.marginKg')} v={M(r.realized_margin_per_kg)} />}
        <div className="flex items-center justify-between border-t border-fresh/20 pt-1.5 text-sm"><span className="text-muted">{t('fin.remaining')}: {fmtKg(r.remaining_g, lang)} {t('common.kg')} · {M(r.remaining_cost)} <Badge tone="warn">{t('common.est')}</Badge></span><span className="tabular-nums">{M(r.estimate.potential_profit)}</span></div></Card>)}
      <p className="text-xs text-muted">{t('fin.profitFootnote')}</p></div>
  );
}
function Rates() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const list = useGet<any[]>('/v1/exchange-rates'); const base = useGet<any>('/v1/settings').data?.base_currency ?? 'TND'; const [add, setAdd] = useState(false);
  return (
    <div className="space-y-3"><p className="text-xs text-muted">{t('fin.ratesHint', { base })}</p><Button className="flex w-full items-center justify-center gap-2" onClick={() => { op.reset(); setAdd(true); }}><Plus size={18} aria-hidden />{t('fin.addRate')}</Button>
      {(list.data ?? []).length === 0 ? <Empty>{t('common.none')}</Empty> : (list.data ?? []).map((r) => <Card key={r.id} className="flex items-center justify-between"><span className="font-medium">1 {r.currency} = {Number(r.rate)} {base}</span><span className="text-xs text-muted">{fmtDate(Number(r.effective_date), lang)}</span></Card>)}
      {add && <Sheet title={t('fin.addRate')} onClose={() => setAdd(false)}><Form fields={[{ name: 'currency', label: t('f.currency'), type: 'select', options: CURS.filter((c) => c.value !== base) }, { name: 'rate', label: t('fin.rateValue', { base }), type: 'number', req: true }, { name: 'date', label: t('f.date'), type: 'date' }]} initial={{ date: today() }} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />}
        onSubmit={async (v) => { const o = await op.run('crud.create', { entity: 'exchange-rates', data: { id: crypto.randomUUID(), currency: v.currency, rate: num(v.rate), effective_date: dateToMs(v.date) } }); if (o.state === 'confirmed') { await list.reload(); setAdd(false); } }} /></Sheet>}
    </div>
  );
}
void useNav;
