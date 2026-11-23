import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Banknote, BarChart3, Bell, Boxes, Coins, Container, Gauge, Landmark, Layers, Receipt, Scale, ShieldAlert, ShoppingCart, SlidersHorizontal, Snowflake, Sparkles, TrendingDown, TrendingUp, Wallet, Warehouse, type LucideIcon } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOptions } from '../lib/hooks';
import { fmtKg, fmtMoney, fmtPct, fmtTons } from '../lib/format';
import { DAY } from '../lib/units';
import { DEFAULT_SHORTCUTS, NAV, canDo } from '../nav';
import { Avatar, Badge, Button, Card, Empty, ErrorNote, KpiTile, SectionTitle, Sheet, Spinner, type Tone } from '../ui/kit';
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
  const Kpi = ({ label, value, sub, tone, icon, bad, to }: { label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone; bad?: boolean; icon: LucideIcon; to?: [string, string?] }) => <KpiTile icon={icon} label={label} value={value} sub={sub} tone={tone} negative={bad} onClick={to && canDo(nav.role, NAV.find((n) => n.id === to[0])?.perm ?? '') ? () => nav.go(to[0], to[1]) : undefined} />;
  const go = (id: string, arg?: string) => (NAV.some((n) => n.id === id && canDo(nav.role, n.perm)) ? () => nav.go(id, arg) : undefined);
  const H = ({ children, icon }: { children: React.ReactNode; icon?: LucideIcon }) => <SectionTitle icon={icon}>{children}</SectionTitle>;
  const Ct = ({ children, icon: I }: { children: React.ReactNode; icon?: LucideIcon }) => <h3 className="flex items-center gap-2 text-[15px] font-bold text-forest">{I && <I size={16} className="text-leaf" aria-hidden />}{children}</h3>;
  const nameOfAction = (a: string) => t(`rec.${a}`);
  const alerts = (inv.lots_requiring_inspection || 0) + (inv.products_past_deadline?.length || 0) + (x.alerts?.unread || 0);
  return (
    <div className="space-y-3.5">
      {d.stale && <p className="text-xs text-muted">{t('common.offline')}</p>}
      <section className="bg-hero relative overflow-hidden rounded-[28px] p-5 text-white shadow-float">
        <div className="absolute -end-10 -top-10 size-40 rounded-full bg-white/5" aria-hidden /><div className="absolute -bottom-12 start-6 size-28 rounded-full bg-fresh/15" aria-hidden />
        <div className="relative">
          <button type="button" onClick={go(fin ? 'finance' : 'inventory')} className="press block w-full text-start"><div className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-mint/80"><Wallet size={14} aria-hidden />{fin ? t('dashboard.value') : t('dashboard.stored')}</div>
          <div className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight tabular-nums">{fin ? M(fin.inventory_acquisition_value) : KG(inv.stored_g)}</div></button>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {[{ l: t('dashboard.stored'), v: `${fmtTons(inv.stored_g, lang)} ${t('common.tons')}`, to: 'inventory' }, { l: t('dashboard.lots'), v: String(inv.active_lots), to: 'inventory' }, { l: t('dashboard.utilisation'), v: fmtPct(inv.overall_utilization_pct, lang), to: 'warehouses' }].map((c) => <button type="button" onClick={go(c.to)} key={c.l} className="press rounded-2xl bg-white/10 px-3 py-2 text-start backdrop-blur-sm"><div className="text-[10px] font-semibold uppercase leading-tight tracking-wide text-mint/75">{c.l}</div><div className="mt-0.5 truncate text-[15px] font-bold tabular-nums">{c.v}</div></button>)}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <label className="block"><span className="sr-only">{t('dashboard.period')}</span><select aria-label={t('dashboard.period')} value={period} onChange={(e) => setPeriod(e.target.value as any)} className="min-h-11 w-full rounded-xl border-0 bg-white/15 px-3 text-sm font-semibold text-white outline-none">{PERIODS.map((p) => <option key={p} value={p} className="text-ink">{t(`dashboard.p_${p}`)}</option>)}</select></label>
            <label className="block"><span className="sr-only">{t('f.product')}</span><select aria-label={t('f.product')} value={pid} onChange={(e) => setPid(e.target.value)} className="min-h-11 w-full rounded-xl border-0 bg-white/15 px-3 text-sm font-semibold text-white outline-none"><option value="" className="text-ink">{t('f.allProducts')}</option>{prods.options.map((o) => <option key={o.value} value={o.value} className="text-ink">{o.label}</option>)}</select></label>
          </div>
        </div>
      </section>
      {alerts > 0 && <button className="press w-full text-start" onClick={() => nav.go('notifications')}><div className="flex items-center gap-3 rounded-3xl bg-amber-soft p-3.5 ring-1 ring-gold/30"><Avatar icon={Bell} tone="gold" size={40} /><div className="min-w-0 flex-1"><div className="text-sm font-bold text-gold-deep">{x.alerts?.unread > 0 ? t('dashboard.unreadAlerts', { n: x.alerts.unread }) : t('dashboard.deadlines')}</div>{inv.lots_requiring_inspection > 0 && <div className="text-xs text-gold-deep/80">{t('dashboard.inspection')}: {inv.lots_requiring_inspection}</div>}</div></div></button>}

      <div className="flex items-center justify-between"><H>{t('dashboard.shortcuts')}</H><button onClick={() => setEdit(true)} className="press grid size-10 place-items-center rounded-xl text-muted" aria-label={t('dashboard.customize')}><SlidersHorizontal size={18} aria-hidden /></button></div>
      <div className="grid grid-cols-4 gap-2.5">{shortcuts.map((id, i) => { const n = NAV.find((v) => v.id === id)!; const I = n.icon; const tn = (['green', 'gold', 'sky', 'rose'] as const)[i % 4]; return <button key={id} onClick={() => nav.go(id)} className="press flex min-h-[5.25rem] flex-col items-center justify-center gap-1.5 rounded-3xl bg-white p-2 text-center shadow-card ring-1 ring-forest/[.04]"><Avatar icon={I} tone={tn} size={38} /><span className="text-[11px] font-semibold leading-tight text-ink">{t(`nav.${id}`)}</span></button>; })}</div>

      {fin && <><H icon={Wallet}>{t('dashboard.financial')}</H>
        <div className="grid grid-cols-2 gap-2.5">
          <Kpi icon={Coins} label={t('dashboard.estValue')} to={['inventory']} value={M(fin.estimated_inventory_value)} sub={<><Badge tone="warn">{t('common.est')}</Badge> {fmtPct(fin.estimate_coverage_pct, lang)} {t('dashboard.priced')}</>} />
          <Kpi icon={ShoppingCart} tone="sky" label={t('dashboard.purchases')} to={['purchases']} value={M(fin.total_purchases)} />
          <Kpi icon={Receipt} label={t('dashboard.sales')} to={['sales']} value={M(fin.total_sales_ordered)} sub={`${t('dashboard.recognised')}: ${M(fin.revenue_recognised)}`} />
          <Kpi icon={TrendingUp} label={t('dashboard.grossProfit')} to={['finance','profit']} value={M(fin.realized_gross_profit)} bad={!!(fin.realized_gross_profit < 0)} sub={<Badge tone="ok">{t('common.actual')}</Badge>} />
          <Kpi icon={Sparkles} tone="gold" label={t('dashboard.potentialProfit')} to={['finance','profit']} value={M(fin.estimated_potential_profit)} sub={<Badge tone="warn">{t('common.est')}</Badge>} />
          <Kpi icon={Landmark} tone="gold" label={t('dashboard.opex')} to={['finance','expenses']} value={M(fin.operating_expenses)} />
          <Kpi icon={Scale} label={t('dashboard.netResult')} to={['finance','summary']} value={M(fin.net_operating_result)} bad={!!(fin.net_operating_result < 0)} />
          <Kpi icon={ArrowUpRight} tone="rose" label={t('dashboard.payable')} to={['finance','owed']} value={M(fin.accounts_payable)} />
          <Kpi icon={ArrowDownLeft} label={t('dashboard.receivable')} to={['finance','owed']} value={M(fin.accounts_receivable)} />
          <Kpi icon={Banknote} tone="sky" label={t('dashboard.cashFlow')} to={['finance','summary']} value={M(fin.net_cash_flow)} bad={!!(fin.net_cash_flow < 0)} sub={t('dashboard.cashNote')} />
        </div></>}

      <H icon={Boxes}>{t('dashboard.inventory')}</H>
      <div className="grid grid-cols-2 gap-2.5">
        <Kpi icon={Scale} label={t('dashboard.stored')} to={['inventory']} value={KG(inv.stored_g)} sub={`${fmtTons(inv.stored_g, lang)} ${t('common.tons')}`} /><Kpi icon={Layers} tone="sky" label={t('dashboard.lots')} to={['inventory']} value={inv.active_lots} />
        <Kpi icon={Container} tone="gold" label={t('dashboard.cratesOcc')} to={['crates','occupied']} value={inv.crates_occupied} /><Kpi icon={Container} tone="neutral" label={t('dashboard.cratesEmpty')} to={['crates','empty']} value={inv.crates_empty} />
        <Kpi icon={Gauge} label={t('dashboard.utilisation')} to={['warehouses']} value={fmtPct(inv.overall_utilization_pct, lang)} /><Kpi icon={ShieldAlert} tone="rose" label={t('dashboard.inspection')} to={['inventory']} value={inv.lots_requiring_inspection} bad={!!(inv.lots_requiring_inspection)} />
        <div className="col-span-2"><Kpi icon={TrendingDown} tone="rose" label={t('dashboard.losses')} to={['inventory','ledger']} value={KG(inv.recorded_losses_g)} sub={inv.losses_breakdown.map((l: any) => `${t(`dashboard.loss_${l.src}`)}: ${fmtKg(l.g, lang)}`).join(' · ')} /></div>
      </div>
      {inv.cold_room_utilization.length > 0 && <Card onClick={go('coldrooms')} className="space-y-3"><Ct icon={Snowflake}>{t('dashboard.coldRooms')}</Ct>
        <BarList items={inv.cold_room_utilization.map((c: any) => ({ label: `${c.name}${c.alarm ? ' ⚠' : ''}`, value: c.pct ?? 0, sub: c.capacity_g ? `${KG(c.stored_g)} / ${KG(c.capacity_g)}` : KG(c.stored_g) }))} fmt={(n) => `${n}%`} /></Card>}
      {inv.warehouse_utilization.length > 0 && <Card onClick={go('warehouses')} className="space-y-3"><Ct icon={Warehouse}>{t('nav.warehouses')}</Ct><BarList items={inv.warehouse_utilization.map((w: any) => ({ label: w.name, value: w.pct ?? 0, sub: KG(w.stored_g) }))} fmt={(n) => `${n}%`} /></Card>}
      {(inv.products_approaching_deadline.length > 0 || inv.products_past_deadline.length > 0) && <Card onClick={go('inventory')} className="space-y-2"><Ct icon={AlertTriangle}>{t('dashboard.deadlines')}</Ct>
        <div className="flex flex-wrap gap-2">{inv.products_past_deadline.map((p: any) => <Badge key={`p${p.product_id}`} tone="bad">{p.name} · {t('f.pastDeadline')}</Badge>)}{inv.products_approaching_deadline.map((p: any) => <Badge key={`a${p.product_id}`} tone="warn">{p.name}</Badge>)}</div></Card>}

      <H icon={Sparkles}>{t('dashboard.insights')}</H>
      {ins.recommended_to_sell.length > 0 ? <Card onClick={go('sales')} className="space-y-2"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.recommended')}</h3>{ins.recommended_to_sell.map((r: any) => <div key={r.product_id} className="flex items-start justify-between gap-2 text-sm"><div><div className="font-medium">{r.product_name}</div><div className="text-xs text-muted">{t(`rec.why_${r.reason}`)}</div></div><div className="text-end"><Badge tone={r.action === 'sell_now' ? 'bad' : 'warn'}>{nameOfAction(r.action)}</Badge>{r.forecast.margin_per_kg_millimes !== null && <div className="mt-0.5 text-xs tabular-nums text-muted">{M(r.forecast.margin_per_kg_millimes)}/{t('common.kg')} <Badge tone="warn">{t('common.forecast')}</Badge></div>}</div></div>)}</Card> : <Card><Empty>{t('dashboard.noRecs')}</Empty></Card>}
      {ins.most_profitable_products.length > 0 && <Card onClick={go('finance','profit')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.topProducts')}</h3><BarList items={ins.most_profitable_products.map((p: any) => ({ label: p.product_name, value: p.realized_gross_profit, sub: `${t('dashboard.perKg')} ${M(p.realized_margin_per_kg)}` }))} fmt={M} /></Card>}
      {ins.best_lots.length > 0 && <Card onClick={go('finance','profit')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.bestLots')}</h3><BarList items={ins.best_lots.map((l: any) => ({ label: `${l.lot_number} · ${l.product_name}`, value: l.realized_margin_per_kg ?? 0 }))} fmt={(n) => `${M(n)}/${t('common.kg')}`} /></Card>}
      {(ins.rising_prices.length > 0 || ins.declining_prices.length > 0) && <Card onClick={go('market')} className="space-y-2"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.priceMoves')}</h3>
        {ins.rising_prices.map((p: any) => <div key={`r${p.product_id}${p.market}`} className="flex items-center gap-2 text-sm"><TrendingUp size={16} className="text-leaf" aria-hidden /><span className="flex-1">{p.name} · {p.market}</span><span className="tabular-nums text-leaf">+{M(Math.round(p.trendPerDay))}/{t('dashboard.day')}</span></div>)}
        {ins.declining_prices.map((p: any) => <div key={`d${p.product_id}${p.market}`} className="flex items-center gap-2 text-sm"><TrendingDown size={16} className="text-danger" aria-hidden /><span className="flex-1">{p.name} · {p.market}</span><span className="tabular-nums text-danger">{M(Math.round(p.trendPerDay))}/{t('dashboard.day')}</span></div>)}</Card>}

      <H icon={BarChart3}>{t('dashboard.charts')}</H>
      {ch.purchases_vs_sales.length > 0 && <Card onClick={go('finance','summary')} className="space-y-2"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.purchasesVsSales')}</h3><Columns data={ch.purchases_vs_sales.map((m: any) => ({ label: m.month, v: [m.purchases, m.sales] }))} series={[{ name: t('dashboard.purchases') }, { name: t('dashboard.recognised'), color: 1 }]} fmt={M} /></Card>}
      {ch.monthly_profitability.length > 0 && <Card onClick={go('finance','summary')} className="space-y-2"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.monthlyProfit')}</h3><Columns data={ch.monthly_profitability.map((m: any) => ({ label: m.month, v: [m.gross_profit, m.net_result] }))} series={[{ name: t('dashboard.grossProfit') }, { name: t('dashboard.netResult'), color: 1 }]} fmt={M} /></Card>}
      {ch.inventory_value.length > 0 && fin && <Card onClick={go('inventory')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.inventoryValue')}</h3><BarList items={ch.inventory_value.map((p: any) => ({ label: p.name, value: p.estimated_value ?? 0, sub: `${t('dashboard.value')}: ${M(p.cost)}` }))} fmt={M} /></Card>}
      {ch.product_distribution.length > 0 && <Card onClick={go('inventory')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.distribution')}</h3><Donut items={ch.product_distribution.map((p: any) => ({ label: p.name, value: p.qty_g }))} fmt={KG} /></Card>}
      <Card onClick={go('inventory')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.aging')}</h3><BarList items={ch.stock_aging.map((b: any) => ({ label: `${b.bucket} ${t('dashboard.days')}`, value: b.qty_g }))} fmt={KG} /></Card>
      {ch.storage_capacity.length > 0 && <Card onClick={go('warehouses')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.capacity')}</h3><BarList items={ch.storage_capacity.map((c: any) => ({ label: c.name, value: c.stored_g, sub: c.capacity_g ? `${t('dashboard.of')} ${KG(c.capacity_g)}` : undefined }))} fmt={KG} /></Card>}
      {ch.sales_performance.length > 0 && <Card onClick={go('sales')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.salesPerf')}</h3><BarList items={ch.sales_performance.map((p: any) => ({ label: p.name, value: p.sales_value, sub: `${t('dashboard.grossProfit')}: ${M(p.profit)}` }))} fmt={M} /></Card>}
      {ch.expenses_breakdown.length > 0 && <Card onClick={go('finance','expenses')} className="space-y-3"><h3 className="text-[15px] font-bold text-forest">{t('dashboard.expenses')}</h3><Donut items={ch.expenses_breakdown.map((e: any) => ({ label: t(`exp.${e.category}`), value: e.amount }))} fmt={M} /></Card>}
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
