import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Bell, SlidersHorizontal, Snowflake, TrendingDown, TrendingUp } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOptions } from '../lib/hooks';
import { fmtKg, fmtMoney, fmtPct, fmtTons } from '../lib/format';
import { DAY } from '../lib/units';
import { DEFAULT_SHORTCUTS, NAV, canDo } from '../nav';
import { Badge, Button, Card, Empty, ErrorNote, Select, Sheet, Spinner } from '../ui/kit';
import { BarList, Columns, Donut } from '../ui/charts';

const PERIODS = ['month', 'quarter', 'year', 'all'] as const;
function range(p: (typeof PERIODS)[number]) { const now = Date.now(), d = new Date(); return { from: p === 'month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : p === 'quarter' ? now - 90 * DAY : p === 'year' ? now - 365 * DAY : 0, to: now }; }

export function Dashboard() {
  const { t } = useTranslation(); const lang = useLang(); const nav = useNav();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('year'); const [pid, setPid] = useState('');
  const r = useMemo(() => range(period), [period]);
  const d = useGet<any>(`/v1/analytics/dashboard?from=${r.from}&to=${r.to}${pid ? `&productId=${pid}` : ''}`, [period, pid]);
  const prods = useOptions('/v1/products', (p) => p.name); const prefs = useGet<{ shortcuts?: string[] }>('/v1/me/prefs');
  const [edit, setEdit] = useState(false); const M = (n: number | null | undefined) => (n === null || n === undefined ? '—' : fmtMoney(n, lang));
  const KG = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  const shortcuts = (prefs.data?.shortcuts?.length ? prefs.data.shortcuts : DEFAULT_SHORTCUTS).filter((id) => NAV.some((n) => n.id === id && canDo(nav.role, n.perm)));
  async function saveShortcuts(ids: string[]) { await call('/v1/me/prefs', { method: 'PUT', body: JSON.stringify({ shortcuts: ids }) }); await prefs.reload(); setEdit(false); }
  if (d.error && !d.data) return <ErrorNote>{t(`errors.${d.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>;
  if (!d.data) return <Spinner />;
  const x = d.data, fin = x.financial, inv = x.inventory, ins = x.insights, ch = x.charts;
  const Kpi = ({ label, value, sub, tone }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'bad' | 'ok' }) => <Card className="!p-3.5"><div className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</div><div className={`mt-0.5 text-lg font-semibold tabular-nums ${tone === 'bad' ? 'text-danger' : 'text-forest'}`}>{value}</div>{sub && <div className="mt-0.5 text-[11px] text-muted">{sub}</div>}</Card>;
  const H = ({ children }: { children: React.ReactNode }) => <h2 className="mt-2 text-sm font-semibold uppercase tracking-wide text-forest">{children}</h2>;
  const nameOfAction = (a: string) => t(`rec.${a}`);
  return (
    <div className="space-y-3">
      {d.stale && <p className="text-xs text-muted">{t('common.offline')}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Select label={t('dashboard.period')} value={period} onChange={(e) => setPeriod(e.target.value as any)} options={PERIODS.map((p) => ({ value: p, label: t(`dashboard.p_${p}`) }))} />
        <Select label={t('f.product')} value={pid} onChange={(e) => setPid(e.target.value)} options={[{ value: '', label: t('f.allProducts') }, ...prods.options]} />
      </div>
      {x.alerts?.unread > 0 && <button className="w-full text-start" onClick={() => nav.go('notifications')}><Card className="flex items-center gap-3 !bg-gold/20"><Bell className="text-gold-deep" aria-hidden /><div className="text-sm font-semibold">{t('dashboard.unreadAlerts', { n: x.alerts.unread })}</div></Card></button>}

      <div className="flex items-center justify-between"><H>{t('dashboard.shortcuts')}</H><button onClick={() => setEdit(true)} className="grid size-10 place-items-center text-muted" aria-label={t('dashboard.customize')}><SlidersHorizontal size={18} aria-hidden /></button></div>
      <div className="grid grid-cols-4 gap-2">{shortcuts.map((id) => { const n = NAV.find((v) => v.id === id)!; const I = n.icon; return <button key={id} onClick={() => nav.go(id)} className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-2xl bg-white p-2 text-center shadow-card active:bg-mint"><I size={22} className="text-leaf" aria-hidden /><span className="text-[11px] font-medium leading-tight">{t(`nav.${id}`)}</span></button>; })}</div>

      {fin && <><H>{t('dashboard.financial')}</H>
        <div className="grid grid-cols-2 gap-2">
          <Kpi label={t('dashboard.value')} value={M(fin.inventory_acquisition_value)} />
          <Kpi label={t('dashboard.estValue')} value={M(fin.estimated_inventory_value)} sub={<><Badge tone="warn">{t('common.est')}</Badge> {fmtPct(fin.estimate_coverage_pct, lang)} {t('dashboard.priced')}</>} />
          <Kpi label={t('dashboard.purchases')} value={M(fin.total_purchases)} /><Kpi label={t('dashboard.sales')} value={M(fin.total_sales_ordered)} sub={`${t('dashboard.recognised')}: ${M(fin.revenue_recognised)}`} />
          <Kpi label={t('dashboard.grossProfit')} value={M(fin.realized_gross_profit)} tone={fin.realized_gross_profit < 0 ? 'bad' : undefined} sub={<Badge tone="ok">{t('common.actual')}</Badge>} />
          <Kpi label={t('dashboard.potentialProfit')} value={M(fin.estimated_potential_profit)} sub={<Badge tone="warn">{t('common.est')}</Badge>} />
          <Kpi label={t('dashboard.opex')} value={M(fin.operating_expenses)} /><Kpi label={t('dashboard.netResult')} value={M(fin.net_operating_result)} tone={fin.net_operating_result < 0 ? 'bad' : undefined} />
          <Kpi label={t('dashboard.payable')} value={M(fin.accounts_payable)} /><Kpi label={t('dashboard.receivable')} value={M(fin.accounts_receivable)} />
          <div className="col-span-2"><Kpi label={t('dashboard.cashFlow')} value={M(fin.net_cash_flow)} tone={fin.net_cash_flow < 0 ? 'bad' : undefined} sub={t('dashboard.cashNote')} /></div>
        </div></>}

      <H>{t('dashboard.inventory')}</H>
      <div className="grid grid-cols-2 gap-2">
        <Kpi label={t('dashboard.stored')} value={KG(inv.stored_g)} sub={`${fmtTons(inv.stored_g, lang)} ${t('common.tons')}`} /><Kpi label={t('dashboard.lots')} value={inv.active_lots} />
        <Kpi label={t('dashboard.cratesOcc')} value={inv.crates_occupied} /><Kpi label={t('dashboard.cratesEmpty')} value={inv.crates_empty} />
        <Kpi label={t('dashboard.utilisation')} value={fmtPct(inv.overall_utilization_pct, lang)} /><Kpi label={t('dashboard.inspection')} value={inv.lots_requiring_inspection} tone={inv.lots_requiring_inspection ? 'bad' : undefined} />
        <div className="col-span-2"><Kpi label={t('dashboard.losses')} value={KG(inv.recorded_losses_g)} sub={inv.losses_breakdown.map((l: any) => `${t(`dashboard.loss_${l.src}`)}: ${fmtKg(l.g, lang)}`).join(' · ')} /></div>
      </div>
      {inv.cold_room_utilization.length > 0 && <Card className="space-y-3"><h3 className="flex items-center gap-2 text-sm font-semibold"><Snowflake size={16} aria-hidden />{t('dashboard.coldRooms')}</h3>
        <BarList items={inv.cold_room_utilization.map((c: any) => ({ label: `${c.name}${c.alarm ? ' ⚠' : ''}`, value: c.pct ?? 0, sub: c.capacity_g ? `${KG(c.stored_g)} / ${KG(c.capacity_g)}` : KG(c.stored_g) }))} fmt={(n) => `${n}%`} /></Card>}
      {inv.warehouse_utilization.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('nav.warehouses')}</h3><BarList items={inv.warehouse_utilization.map((w: any) => ({ label: w.name, value: w.pct ?? 0, sub: KG(w.stored_g) }))} fmt={(n) => `${n}%`} /></Card>}
      {(inv.products_approaching_deadline.length > 0 || inv.products_past_deadline.length > 0) && <Card className="space-y-2"><h3 className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle size={16} className="text-gold-deep" aria-hidden />{t('dashboard.deadlines')}</h3>
        <div className="flex flex-wrap gap-2">{inv.products_past_deadline.map((p: any) => <Badge key={`p${p.product_id}`} tone="bad">{p.name} · {t('f.pastDeadline')}</Badge>)}{inv.products_approaching_deadline.map((p: any) => <Badge key={`a${p.product_id}`} tone="warn">{p.name}</Badge>)}</div></Card>}

      <H>{t('dashboard.insights')}</H>
      {ins.recommended_to_sell.length > 0 ? <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('dashboard.recommended')}</h3>{ins.recommended_to_sell.map((r: any) => <div key={r.product_id} className="flex items-start justify-between gap-2 text-sm"><div><div className="font-medium">{r.product_name}</div><div className="text-xs text-muted">{t(`rec.why_${r.reason}`)}</div></div><div className="text-end"><Badge tone={r.action === 'sell_now' ? 'bad' : 'warn'}>{nameOfAction(r.action)}</Badge>{r.forecast.margin_per_kg_millimes !== null && <div className="mt-0.5 text-xs tabular-nums text-muted">{M(r.forecast.margin_per_kg_millimes)}/{t('common.kg')} <Badge tone="warn">{t('common.forecast')}</Badge></div>}</div></div>)}</Card> : <Card><Empty>{t('dashboard.noRecs')}</Empty></Card>}
      {ins.most_profitable_products.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.topProducts')}</h3><BarList items={ins.most_profitable_products.map((p: any) => ({ label: p.product_name, value: p.realized_gross_profit, sub: `${t('dashboard.perKg')} ${M(p.realized_margin_per_kg)}` }))} fmt={M} /></Card>}
      {ins.best_lots.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.bestLots')}</h3><BarList items={ins.best_lots.map((l: any) => ({ label: `${l.lot_number} · ${l.product_name}`, value: l.realized_margin_per_kg ?? 0 }))} fmt={(n) => `${M(n)}/${t('common.kg')}`} /></Card>}
      {(ins.rising_prices.length > 0 || ins.declining_prices.length > 0) && <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('dashboard.priceMoves')}</h3>
        {ins.rising_prices.map((p: any) => <div key={`r${p.product_id}${p.market}`} className="flex items-center gap-2 text-sm"><TrendingUp size={16} className="text-leaf" aria-hidden /><span className="flex-1">{p.name} · {p.market}</span><span className="tabular-nums text-leaf">+{M(Math.round(p.trendPerDay))}/{t('dashboard.day')}</span></div>)}
        {ins.declining_prices.map((p: any) => <div key={`d${p.product_id}${p.market}`} className="flex items-center gap-2 text-sm"><TrendingDown size={16} className="text-danger" aria-hidden /><span className="flex-1">{p.name} · {p.market}</span><span className="tabular-nums text-danger">{M(Math.round(p.trendPerDay))}/{t('dashboard.day')}</span></div>)}</Card>}

      <H>{t('dashboard.charts')}</H>
      {ch.purchases_vs_sales.length > 0 && <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('dashboard.purchasesVsSales')}</h3><Columns data={ch.purchases_vs_sales.map((m: any) => ({ label: m.month, v: [m.purchases, m.sales] }))} series={[{ name: t('dashboard.purchases') }, { name: t('dashboard.recognised'), color: 1 }]} fmt={M} /></Card>}
      {ch.monthly_profitability.length > 0 && <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('dashboard.monthlyProfit')}</h3><Columns data={ch.monthly_profitability.map((m: any) => ({ label: m.month, v: [m.gross_profit, m.net_result] }))} series={[{ name: t('dashboard.grossProfit') }, { name: t('dashboard.netResult'), color: 1 }]} fmt={M} /></Card>}
      {ch.inventory_value.length > 0 && fin && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.inventoryValue')}</h3><BarList items={ch.inventory_value.map((p: any) => ({ label: p.name, value: p.estimated_value ?? 0, sub: `${t('dashboard.value')}: ${M(p.cost)}` }))} fmt={M} /></Card>}
      {ch.product_distribution.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.distribution')}</h3><Donut items={ch.product_distribution.map((p: any) => ({ label: p.name, value: p.qty_g }))} fmt={KG} /></Card>}
      <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.aging')}</h3><BarList items={ch.stock_aging.map((b: any) => ({ label: `${b.bucket} ${t('dashboard.days')}`, value: b.qty_g }))} fmt={KG} /></Card>
      {ch.storage_capacity.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.capacity')}</h3><BarList items={ch.storage_capacity.map((c: any) => ({ label: c.name, value: c.stored_g, sub: c.capacity_g ? `${t('dashboard.of')} ${KG(c.capacity_g)}` : undefined }))} fmt={KG} /></Card>}
      {ch.sales_performance.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.salesPerf')}</h3><BarList items={ch.sales_performance.map((p: any) => ({ label: p.name, value: p.sales_value, sub: `${t('dashboard.grossProfit')}: ${M(p.profit)}` }))} fmt={M} /></Card>}
      {ch.expenses_breakdown.length > 0 && <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('dashboard.expenses')}</h3><Donut items={ch.expenses_breakdown.map((e: any) => ({ label: t(`exp.${e.category}`), value: e.amount }))} fmt={M} /></Card>}
      {edit && <ShortcutEditor role={nav.role} current={shortcuts} onSave={saveShortcuts} onClose={() => setEdit(false)} />}
    </div>
  );
}

function ShortcutEditor({ role, current, onSave, onClose }: { role: string; current: string[]; onSave: (ids: string[]) => void; onClose: () => void }) {
  const { t } = useTranslation(); const [sel, setSel] = useState(current);
  return <Sheet title={t('dashboard.customize')} onClose={onClose}><div className="space-y-2">
    {NAV.filter((n) => n.id !== 'dashboard' && canDo(role, n.perm)).map((n) => { const I = n.icon; return <label key={n.id} className="flex min-h-12 items-center gap-3 rounded-xl bg-white px-4"><input type="checkbox" className="size-5 accent-[#267A50]" checked={sel.includes(n.id)} onChange={(e) => setSel(e.target.checked ? [...sel, n.id].slice(0, 8) : sel.filter((x) => x !== n.id))} /><I size={18} className="text-leaf" aria-hidden /><span className="text-sm">{t(`nav.${n.id}`)}</span></label>; })}
    <p className="text-xs text-muted">{t('dashboard.maxShortcuts')}</p><Button className="w-full" onClick={() => onSave(sel)}>{t('common.save')}</Button></div></Sheet>;
}
