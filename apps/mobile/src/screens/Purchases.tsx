import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ClipboardCheck, Pencil, ShoppingCart, Trash2, Undo2 } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { dateToMs, kgToG, moneyToM, msToDate, num, today } from '../lib/units';
import { AddBar, Badge, Button, Card, DangerButton, Empty, ErrorNote, Form, IconButton, ListItem, OutcomeBanner, Search, Sheet, Spinner, type FieldDef } from '../ui/kit';
import { PaymentList } from '../ui/payments';

const CURRENCIES = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
const tone = (s: string) => (s === 'paid' ? 'ok' : s === 'partial' ? 'warn' : 'bad') as 'ok' | 'warn' | 'bad';

export function Purchases() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const nav = useNav();
  const lots = useGet<any[]>('/v1/purchases'); const settings = useGet<any>('/v1/settings'); const base = settings.data?.base_currency ?? 'TND';
  const prods = useOptions('/v1/products', (p) => `${p.name}${p.variety ? ` · ${p.variety}` : ''}`); const sups = useOptions('/v1/suppliers', (s) => s.name);
  const [verr, setVerr] = useState<string | null>(null); const [sheet, setSheet] = useState(false); const [detail, setDetail] = useState<any | null>(null); const [paying, setPaying] = useState(false); const [q, setQ] = useState(''); const [editing, setEditing] = useState(false);
  const fields: FieldDef[] = [
    { name: 'productId', label: t('f.product'), type: 'select', options: prods.options, req: true },
    { name: 'supplierId', label: t('f.supplier'), type: 'select', options: [{ value: '', label: '—' }, ...sups.options] },
    { name: 'date', label: t('f.date'), type: 'date', req: true }, { name: 'qty', label: t('f.qtyKg'), type: 'number', req: true, half: true }, { name: 'price', label: t('f.pricePerKg'), type: 'number', req: true, half: true },
    { name: 'currency', label: t('f.currency'), type: 'select', options: CURRENCIES, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base, hint: t('f.fxHint') },
    { name: 'transport', label: t('f.transport'), type: 'number', half: true }, { name: 'loading', label: t('f.loadingExp'), type: 'number', half: true },
    { name: 'unloading', label: t('f.unloadingExp'), type: 'number', half: true }, { name: 'commission', label: t('f.commission'), type: 'number', half: true },
    { name: 'other', label: t('f.otherExp'), type: 'number' }, { name: 'notes', label: t('f.notes'), type: 'textarea' },
  ];
  async function update(v: Record<string, string>) {
    const received = detail.received_g > 0; const m = (k: string) => { const x = moneyToM(v[k]); return Number.isFinite(x) ? x : 0; };
    const payload: Record<string, unknown> = { lotId: detail.id, supplierId: v.supplierId || '', notes: v.notes || '', purchasedAt: dateToMs(v.date) };
    if (!received) {
      const qty = kgToG(v.qty), price = moneyToM(v.price); const fx = v.currency === base ? 1 : num(v.fx);
      if (!(qty > 0) || !(price >= 0) || !(fx > 0)) return setVerr(t('f.invalidNumbers')); setVerr(null);
      Object.assign(payload, { productId: v.productId, grossQtyG: qty, unitPriceMillimes: price, currency: v.currency, fxRate: fx, transportMillimes: m('transport'), loadingMillimes: m('loading'), unloadingMillimes: m('unloading'), commissionMillimes: m('commission'), otherMillimes: m('other') });
    }
    const o = await op.run('purchase.update', payload);
    if (o.state === 'confirmed') { await lots.reload(); await open(detail.id); setEditing(false); }
  }
  async function create(v: Record<string, string>) {
    const qty = kgToG(v.qty), price = moneyToM(v.price); const fx = v.currency === base ? 1 : num(v.fx);
    if (!(qty > 0) || !(price >= 0) || !(fx > 0)) return setVerr(t('f.invalidNumbers')); setVerr(null);
    const m = (k: string) => { const x = moneyToM(v[k]); return Number.isFinite(x) ? x : 0; };
    const o = await op.run('purchase.create', { lotId: crypto.randomUUID(), productId: v.productId, supplierId: v.supplierId || undefined, grossQtyG: qty, unitPriceMillimes: price, currency: v.currency, fxRate: fx, purchasedAt: dateToMs(v.date),
      transportMillimes: m('transport'), loadingMillimes: m('loading'), unloadingMillimes: m('unloading'), commissionMillimes: m('commission'), otherMillimes: m('other'), notes: v.notes || undefined });
    if (o.state !== 'failed') { await lots.reload(); if (o.state === 'confirmed') setSheet(false); }
  }
  async function open(id: string) { setDetail(await call(`/v1/purchases/${id}`)); setPaying(false); setEditing(false); op.reset(); }
  async function removeLot() { const o = await op.run('purchase.delete', { lotId: detail.id }); if (o.state === 'confirmed') { await lots.reload(); setDetail(null); } }
  async function undoReception(id: string) { const o = await op.run('reception.void', { receptionId: id }); if (o.state === 'confirmed') { await lots.reload(); await open(detail.id); } }
  async function pay(v: Record<string, string>) {
    const amt = moneyToM(v.amount); const fx = v.currency === base ? 1 : num(v.fx); if (!(amt > 0) || !(fx > 0)) return setVerr(t('f.invalidNumbers')); setVerr(null);
    const o = await op.run('purchase.pay', { lotId: detail.id, amountMillimes: amt, currency: v.currency, fxRate: fx, method: v.method, paidAt: dateToMs(v.date) });
    if (o.state === 'confirmed') { await lots.reload(); await open(detail.id); setPaying(false); }
  }
  useEffect(() => { if (nav.arg) void open(nav.arg); /* eslint-disable-next-line */ }, []);
  const rows = (lots.data ?? []).filter((l) => !q || `${l.lot_number} ${l.product_name} ${l.supplier_name ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="space-y-3">
      <Search label={t('common.search')} value={q} onChange={setQ} />
      <AddBar onClick={() => { op.reset(); setVerr(null); setSheet(true); }}>{t('f.newPurchase')}</AddBar>
      {lots.error && !lots.data && <ErrorNote>{t(`errors.${lots.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
      {lots.loading && !lots.data ? <Spinner /> : rows.length === 0 ? <Empty icon={ShoppingCart}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{rows.map((l) => (
        <li key={l.id}><ListItem icon={ShoppingCart} tone={l.payment_status === 'paid' ? 'green' : l.payment_status === 'partial' ? 'gold' : 'rose'} onClick={() => open(l.id)}
          title={<span className="flex items-center justify-between gap-2"><span>{l.lot_number}</span><span className="text-sm tabular-nums text-forest">{fmtMoney(l.total_cost_millimes, lang)}</span></span>}
          subtitle={`${l.product_name}${l.supplier_name ? ` · ${l.supplier_name}` : ''}`} meta={`${fmtDate(l.purchased_at, lang)} · ${fmtKg(l.gross_g, lang)} ${t('common.kg')}`}
          badges={<><Badge tone={tone(l.payment_status)}>{t(`f.pay_${l.payment_status}`)}</Badge>{l.received_g < l.gross_g && <Badge tone="warn">{t('f.awaitingReception')}</Badge>}</>} /></li>))}</ul>}
      {sheet && <Sheet title={t('f.newPurchase')} onClose={() => setSheet(false)}><Form fields={fields} initial={{ date: today(), currency: base }} submit={t('common.save')} onSubmit={create} busy={op.busy} extra={<><OutcomeBanner o={op.outcome} />{verr && <ErrorNote>{verr}</ErrorNote>}</>} /></Sheet>}
      {detail && <Sheet title={detail.lot_number} onClose={() => setDetail(null)}>
        <div className="space-y-3">
          <Card className="space-y-1 text-sm">
            <Row k={t('f.product')} v={detail.product_name} /><Row k={t('f.supplier')} v={detail.supplier_name ?? '—'} /><Row k={t('f.date')} v={fmtDate(detail.purchased_at, lang)} />
            <Row k={t('f.grossQty')} v={`${fmtKg(detail.gross_g, lang)} ${t('common.kg')}`} /><Row k={t('f.receivedQty')} v={`${fmtKg(detail.received_g, lang)} ${t('common.kg')}`} />
            <Row k={t('f.acceptedQty')} v={`${fmtKg(detail.accepted_g, lang)} ${t('common.kg')}`} /><Row k={t('f.rejectedQty')} v={`${fmtKg(detail.rejected_g + detail.damaged_g, lang)} ${t('common.kg')}`} />
            <hr className="my-2 border-fresh/20" />
            <Row k={t('f.goods')} v={fmtMoney(detail.goods_millimes, lang)} /><Row k={t('f.expenses')} v={fmtMoney(detail.expenses_millimes, lang)} /><Row k={t('f.totalCost')} v={fmtMoney(detail.total_cost_millimes, lang)} bold />
            <Row k={t('f.costPerKgNet')} v={detail.net_cost_per_kg_millimes === null ? '—' : fmtMoney(detail.net_cost_per_kg_millimes, lang)} />
            {detail.currency !== base && <Row k={t('f.originalPrice')} v={`${fmtMoney(detail.orig_unit_price_millimes, lang, detail.currency)} × ${detail.fx_rate}`} />}
            <hr className="my-2 border-fresh/20" /><Row k={t('f.paid')} v={fmtMoney(detail.paid_millimes, lang)} /><Row k={t('f.outstanding')} v={fmtMoney(detail.outstanding_millimes, lang)} bold />
          </Card>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => { setDetail(null); nav.go('reception', detail.id); }}>{t('nav.reception')}</Button>
            <Button variant="outline" className="flex items-center justify-center gap-2" onClick={() => { op.reset(); setVerr(null); setEditing(true); }}><Pencil size={16} aria-hidden />{t('common.edit')}</Button>
            <Button variant="ghost" disabled={detail.outstanding_millimes <= 0} onClick={() => { op.reset(); setPaying(!paying); }}>{t('f.paySupplier')}</Button>
          </div>
          {paying && <Form fields={[{ name: 'amount', label: t('f.amount'), type: 'number', req: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURRENCIES, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base },
            { name: 'method', label: t('f.method'), type: 'select', options: ['cash', 'bank', 'cheque', 'transfer'].map((m) => ({ value: m, label: t(`f.m_${m}`) })), half: true }, { name: 'date', label: t('f.date'), type: 'date', half: true }]}
            initial={{ currency: base, date: today(), amount: String(detail.outstanding_millimes / 1000) }} submit={t('f.paySupplier')} onSubmit={pay} busy={op.busy} extra={<><OutcomeBanner o={op.outcome} />{verr && <ErrorNote>{verr}</ErrorNote>}</>} />}
          {detail.receptions.length > 0 && <div className="space-y-2"><h3 className="text-[13px] font-bold uppercase tracking-wider text-forest/80">{t('nav.reception')}</h3>{detail.receptions.map((r: any) => <div key={r.id} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 ring-1 ring-forest/[.04]"><div className="min-w-0 flex-1 text-sm"><div className="font-semibold">{t('f.grade')} {r.grade}</div><div className="text-xs text-muted">{fmtDate(r.inspected_at, lang)} · {fmtKg(r.accepted_g, lang)} / {fmtKg(r.received_g, lang)} {t('common.kg')}</div></div><IconButton icon={Undo2} tone="danger" label={t('common.undo')} onClick={() => { if (window.confirm(t('common.confirmUndo'))) void undoReception(r.id); }} /></div>)}</div>}
          <PaymentList payments={detail.payments} refType="lot" base={base} onChanged={async () => { await lots.reload(); await open(detail.id); }} />
          {!paying && <OutcomeBanner o={op.outcome?.state === 'failed' ? op.outcome : null} />}
          <DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={removeLot}>{t('common.remove')}</DangerButton>
        </div>
      </Sheet>}
      {detail && editing && <Sheet title={`${t('common.edit')} · ${detail.lot_number}`} onClose={() => setEditing(false)}>
        <div className="space-y-3">
          {detail.received_g > 0 && <p className="rounded-2xl bg-amber-soft px-4 py-3 text-xs text-gold-deep">{t('errors.has_receptions')}</p>}
          <Form fields={detail.received_g > 0 ? fields.filter((f) => ['supplierId', 'date', 'notes'].includes(f.name)) : fields}
            initial={{ productId: detail.product_id, supplierId: detail.supplier_id ?? '', date: msToDate(detail.purchased_at), qty: String(detail.gross_g / 1000), price: String(detail.orig_unit_price_millimes / 1000), currency: detail.currency, fx: String(detail.fx_rate),
              transport: String(detail.transport_millimes / 1000), loading: String(detail.loading_millimes / 1000), unloading: String(detail.unloading_millimes / 1000), commission: String(detail.commission_millimes / 1000), other: String(detail.other_millimes / 1000), notes: detail.notes ?? '' }}
            submit={t('common.save')} onSubmit={update} busy={op.busy} extra={<><OutcomeBanner o={op.outcome} />{verr && <ErrorNote>{verr}</ErrorNote>}</>} />
        </div></Sheet>}
    </div>
  );
}
export const Row = ({ k, v, bold = false }: { k: string; v: React.ReactNode; bold?: boolean }) => <div className="flex items-baseline justify-between gap-3"><span className="text-muted">{k}</span><span className={`tabular-nums ${bold ? 'font-semibold text-forest' : ''}`}>{v}</span></div>;
