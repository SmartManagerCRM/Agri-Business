import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileX2, Pencil, Plus, Printer, Receipt, Trash2, Undo2 } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { docHtml, type DocKind } from '../lib/docs';
import { printHtml } from '../lib/print';
import { dateToMs, kgToG, moneyToM, num, today } from '../lib/units';
import { PaymentList } from '../ui/payments';
import { AddBar, Badge, Button, Card, DangerButton, Empty, ErrorNote, Field, Form, IconButton, ListItem, OutcomeBanner, Select, Sheet, Spinner, Tabs, TextArea } from '../ui/kit';
import { Row } from './Purchases';

const CURS = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
const st = (s: string) => (s === 'closed' ? 'ok' : s === 'confirmed' ? 'info' : s === 'cancelled' ? 'bad' : 'warn') as 'ok' | 'info' | 'bad' | 'warn';

export function Sales() {
  const { t } = useTranslation(); const lang = useLang(); const nav = useNav(); const [filter, setFilter] = useState('all');
  const list = useGet<any[]>('/v1/sales/orders'); const [builder, setBuilder] = useState(false); const [open, setOpen] = useState<string | null>(nav.arg ?? null);
  const rows = (list.data ?? []).filter((o) => filter === 'all' || o.status === filter);
  return (
    <div className="space-y-3">
      <AddBar onClick={() => setBuilder(true)}>{t('sales.new')}</AddBar>
      <Tabs tabs={[{ id: 'all', label: t('f.all') }, { id: 'quote', label: t('sales.s_quote') }, { id: 'confirmed', label: t('sales.s_confirmed') }, { id: 'closed', label: t('sales.s_closed') }]} value={filter} onChange={setFilter} />
      {list.error && !list.data && <ErrorNote>{t(`errors.${list.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
      {list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={Receipt}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{rows.map((o) => <li key={o.id}><ListItem icon={Receipt} tone={st(o.status) === 'ok' ? 'green' : st(o.status) === 'bad' ? 'rose' : st(o.status) === 'info' ? 'sky' : 'gold'} onClick={() => setOpen(o.id)}
        title={<span className="flex items-center justify-between gap-2"><span>{o.order_no}</span><span className="text-sm tabular-nums text-forest">{fmtMoney(o.total_millimes, lang)}</span></span>}
        subtitle={o.customer_name} meta={fmtDate(o.created_at, lang)}
        badges={<><Badge tone={st(o.status)}>{t(`sales.s_${o.status}`)}</Badge>{o.status !== 'quote' && o.status !== 'cancelled' && <><Badge tone={o.delivery_status === 'full' ? 'ok' : o.delivery_status === 'partial' ? 'warn' : 'neutral'}>{t(`sales.d_${o.delivery_status}`)}</Badge><Badge tone={o.payment_status === 'paid' ? 'ok' : o.payment_status === 'partial' ? 'warn' : 'bad'}>{t(`f.pay_${o.payment_status}`)}</Badge></>}</>} /></li>)}</ul>}
      {builder && <Builder onClose={() => setBuilder(false)} onDone={async (id) => { await list.reload(); setBuilder(false); setOpen(id); }} />}
      {open && <Detail id={open} onClose={() => setOpen(null)} onChanged={list.reload} />}
    </div>
  );
}

function Builder({ onClose, onDone, edit }: { onClose: () => void; onDone: (id: string) => void; edit?: any }) {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp();
  const custs = useOptions('/v1/customers', (c) => c.name); const prods = useOptions('/v1/products', (p) => p.name); const grades = useOptions('/v1/grades', (g) => g.name, (g) => g.name); const fmts = useOptions('/v1/pack-formats', (f) => f.name, (f) => `${f.net_g}g`);
  const base = useGet<any>('/v1/settings').data?.base_currency ?? 'TND';
  const kg = (n: number) => (n ? String(n / 1000) : '');
  const [h, setH] = useState(edit ? { customer: edit.customer_id, kind: edit.kind, scope: edit.scope, currency: edit.currency, fx: String(edit.fx_rate), discount: kg(edit.discount_millimes), transport: kg(edit.transport_millimes), other: kg(edit.other_millimes), notes: edit.notes ?? '' } : { customer: '', kind: 'wholesale', scope: 'local', currency: base, fx: '1', discount: '', transport: '', other: '', notes: '' });
  type L = { product: string; grade: string; pack: string; qty: string; price: string };
  const [lines, setLines] = useState<L[]>(edit ? edit.lines.map((l: any) => ({ product: l.product_id, grade: l.grade, pack: l.pack_format, qty: String(l.qty_g / 1000), price: String(l.orig_unit_price_millimes / 1000) })) : [{ product: '', grade: 'A', pack: 'bulk', qty: '', price: '' }]); const [err, setErr] = useState<string | null>(null);
  const fx = h.currency === base ? 1 : num(h.fx); const goods = lines.reduce((s, l) => s + Math.round(((kgToG(l.qty) || 0) * Math.round((moneyToM(l.price) || 0) * (fx || 0))) / 1000), 0);
  const total = goods - (moneyToM(h.discount || '0') || 0) + (moneyToM(h.transport || '0') || 0) + (moneyToM(h.other || '0') || 0);
  async function save(status: 'quote' | 'confirmed' | 'update') {
    setErr(null); const cust = h.customer || custs.options[0]?.value; if (!cust) return setErr(t('sales.needCustomer')); if (!(fx > 0)) return setErr(t('f.invalidNumbers'));
    const ls = lines.map((l) => ({ productId: l.product || prods.options[0]?.value, grade: l.grade, packFormat: l.pack, qtyG: kgToG(l.qty), unitPriceMillimes: moneyToM(l.price) })); if (ls.some((l) => !l.productId || !(l.qtyG > 0) || !(l.unitPriceMillimes >= 0))) return setErr(t('sales.fillLines'));
    const common = { customerId: cust, kind: h.kind, scope: h.scope, currency: h.currency, fxRate: fx, discountMillimes: moneyToM(h.discount || '0') || 0, transportMillimes: moneyToM(h.transport || '0') || 0, otherMillimes: moneyToM(h.other || '0') || 0, notes: h.notes || undefined, lines: ls };
    const o = edit ? await op.run('sales.update', { orderId: edit.id, ...common }) : await op.run('sales.order', { id: crypto.randomUUID(), status, createdAt: Date.now(), ...common });
    if (o.state === 'confirmed') onDone(edit ? edit.id : o.result.orderId);
  }
  return (
    <Sheet title={edit ? `${t('common.edit')} · ${edit.order_no}` : t('sales.new')} onClose={onClose}><div className="space-y-3">
      <Select label={t('f.customer')} value={h.customer || custs.options[0]?.value || ''} onChange={(e) => setH({ ...h, customer: e.target.value })} options={custs.options} />
      <div className="grid grid-cols-2 gap-3"><Select label={t('sales.kind')} value={h.kind} onChange={(e) => setH({ ...h, kind: e.target.value })} options={['wholesale', 'retail'].map((k) => ({ value: k, label: t(`sales.k_${k}`) }))} /><Select label={t('sales.scope')} value={h.scope} onChange={(e) => setH({ ...h, scope: e.target.value })} options={['local', 'export'].map((k) => ({ value: k, label: t(`sales.sc_${k}`) }))} /></div>
      <div className="grid grid-cols-2 gap-3"><Select label={t('f.currency')} value={h.currency} onChange={(e) => setH({ ...h, currency: e.target.value })} options={CURS} />{h.currency !== base && <Field label={t('f.fxRate', { base })} inputMode="decimal" value={h.fx} onChange={(e) => setH({ ...h, fx: e.target.value })} />}</div>
      {lines.map((l, i) => <Card key={i} className="space-y-2"><div className="flex items-center justify-between"><span className="text-sm font-semibold">{t('sales.line')} {i + 1}</span><button type="button" aria-label={t('common.delete')} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, k) => k !== i))} className="grid size-10 place-items-center text-danger"><Trash2 size={16} aria-hidden /></button></div>
        <Select label={t('f.product')} value={l.product || prods.options[0]?.value || ''} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, product: e.target.value } : x)))} options={prods.options} />
        <div className="grid grid-cols-2 gap-3"><Select label={t('f.grade')} value={l.grade} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, grade: e.target.value } : x)))} options={grades.options.length ? grades.options : [{ value: 'A', label: 'A' }]} /><Select label={t('sales.packaging')} value={l.pack} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, pack: e.target.value } : x)))} options={[{ value: 'bulk', label: t('sales.bulk') }, ...fmts.options]} /></div>
        <div className="grid grid-cols-2 gap-3"><Field label={t('f.qtyKg')} inputMode="decimal" value={l.qty} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} /><Field label={`${t('f.pricePerKg')} (${h.currency})`} inputMode="decimal" value={l.price} onChange={(e) => setLines(lines.map((x, k) => (k === i ? { ...x, price: e.target.value } : x)))} /></div></Card>)}
      <Button type="button" variant="ghost" className="flex w-full items-center justify-center gap-1.5" onClick={() => setLines([...lines, { ...lines[lines.length - 1], qty: '' }])}><Plus size={16} aria-hidden />{t('sales.addLine')}</Button>
      <div className="grid grid-cols-3 gap-3"><Field label={t('f.discount')} inputMode="decimal" value={h.discount} onChange={(e) => setH({ ...h, discount: e.target.value })} /><Field label={t('f.transportCharge')} inputMode="decimal" value={h.transport} onChange={(e) => setH({ ...h, transport: e.target.value })} /><Field label={t('f.otherCharge')} inputMode="decimal" value={h.other} onChange={(e) => setH({ ...h, other: e.target.value })} /></div>
      <p className="text-xs text-muted">{t('sales.chargesHint', { base })}</p><TextArea label={t('f.notes')} value={h.notes} onChange={(e) => setH({ ...h, notes: e.target.value })} />
      <div className="flex justify-between text-lg font-semibold text-forest"><span>{t('doc.total')}</span><span className="tabular-nums">{fmtMoney(total, lang)}</span></div>
      {err && <ErrorNote>{err}</ErrorNote>}<OutcomeBanner o={op.outcome} />
      {edit ? <Button className="w-full" disabled={op.busy} onClick={() => save('update')}>{t('common.save')}</Button> : <div className="grid grid-cols-2 gap-2"><Button variant="ghost" disabled={op.busy} onClick={() => save('quote')}>{t('sales.saveQuote')}</Button><Button disabled={op.busy} onClick={() => save('confirmed')}>{t('sales.confirmOrder')}</Button></div>}
    </div></Sheet>
  );
}

function Detail({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const { t, i18n } = useTranslation(); const lang = useLang(); const op = useOp(); const d = useGet<any>(`/v1/sales/orders/${id}`); const o = d.data; const [act, setAct] = useState<'dispatch' | 'pay' | 'edit' | 'notes' | null>(null); const [qty, setQty] = useState<Record<string, string>>({});
  const base = o?.business?.base_currency ?? 'TND'; const kgf = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  async function run(kind: string, payload: Record<string, unknown>) { const r = await op.run(kind, { orderId: id, ...payload }); if (r.state === 'confirmed') { setAct(null); setQty({}); await d.reload(); onChanged(); } }
  const print = (k: DocKind, pick?: { deliveryId?: string; paymentId?: string }) => printHtml(`${t(`doc.${k}`)} ${o.order_no}`, docHtml(k, o, t, lang, pick), i18n.language === 'ar');
  if (!o) return <Sheet title="…" onClose={onClose}><Spinner /></Sheet>;
  if (act === 'edit') return <Builder edit={o} onClose={() => setAct(null)} onDone={async () => { setAct(null); await d.reload(); onChanged(); }} />;
  const open = o.status === 'confirmed'; const editable = o.status !== 'cancelled' && o.delivered_g === 0 && !o.invoice_no; const remaining = (l: any) => l.qty_g - l.delivered_g;
  return (
    <Sheet title={`${o.order_no} · ${o.customer_name}`} onClose={onClose}><div className="space-y-3">
      <div className="flex items-center justify-between"><Badge tone={st(o.status)}>{t(`sales.s_${o.status}`)}</Badge><span className="text-xs text-muted">{fmtDate(o.created_at, lang)} · {t(`sales.k_${o.kind}`)} · {t(`sales.sc_${o.scope}`)}</span></div>
      <Card className="space-y-2">{o.lines.map((l: any) => <div key={l.id} className="space-y-0.5 text-sm"><div className="flex justify-between gap-2"><span className="font-medium">{l.product_name} <span className="text-xs text-muted">{l.grade}{l.pack_format !== 'bulk' ? ` · ${parseInt(l.pack_format) / 1000}${t('common.kg')}` : ''}</span></span><span className="tabular-nums">{fmtMoney(Math.round((l.qty_g * l.unit_price_millimes) / 1000), lang)}</span></div><div className="text-xs text-muted">{kgf(l.delivered_g)} / {kgf(l.qty_g)} · {fmtMoney(l.unit_price_millimes, lang)}/{t('common.kg')}</div></div>)}
        <hr className="border-fresh/20" /><Row k={t('doc.subtotal')} v={fmtMoney(o.goods_millimes, lang)} />{o.discount_millimes > 0 && <Row k={t('f.discount')} v={`−${fmtMoney(o.discount_millimes, lang)}`} />}{o.transport_millimes > 0 && <Row k={t('f.transportCharge')} v={fmtMoney(o.transport_millimes, lang)} />}{o.other_millimes > 0 && <Row k={t('f.otherCharge')} v={fmtMoney(o.other_millimes, lang)} />}
        <Row k={t('doc.total')} v={fmtMoney(o.total_millimes, lang)} bold /><Row k={t('f.paid')} v={fmtMoney(o.paid_millimes, lang)} /><Row k={t('f.outstanding')} v={fmtMoney(o.outstanding_millimes, lang)} bold /></Card>
      <OutcomeBanner o={op.outcome} />
      <div className="grid grid-cols-2 gap-2">
        {o.status === 'quote' && <Button onClick={() => run('sales.confirm', {})}>{t('sales.confirmOrder')}</Button>}
        {open && <Button onClick={() => { op.reset(); setAct(act === 'dispatch' ? null : 'dispatch'); }}>{t('sales.dispatch')}</Button>}
        {(o.status === 'confirmed' || o.status === 'closed') && <Button variant="ghost" disabled={o.outstanding_millimes <= 0} onClick={() => { op.reset(); setAct(act === 'pay' ? null : 'pay'); }}>{t('sales.takePayment')}</Button>}
        {(o.status === 'confirmed' || o.status === 'closed') && !o.invoice_no && <Button variant="ghost" onClick={() => run('sales.invoice', {})}>{t('sales.makeInvoice')}</Button>}
        {(o.status === 'quote' || (open && o.delivered_g === 0)) && <Button variant="danger" onClick={() => confirm(t('sales.cancelConfirm')) && run('sales.cancel', {})}>{t('sales.cancel')}</Button>}
        {o.status !== 'cancelled' && <Button variant="outline" className="flex items-center justify-center gap-2" onClick={() => { op.reset(); setAct(editable ? 'edit' : 'notes'); }}><Pencil size={16} aria-hidden />{t('common.edit')}</Button>}
        {o.invoice_no && <Button variant="danger" className="flex items-center justify-center gap-2" onClick={() => window.confirm(t('common.confirmUndo')) && run('invoice.void', {})}><FileX2 size={16} aria-hidden />{t('sales.voidInvoice')}</Button>}
      </div>
      {act === 'notes' && <Form fields={[{ name: 'notes', label: t('f.notes'), type: 'textarea' }]} initial={{ notes: o.notes ?? '' }} submit={t('common.save')} busy={op.busy} onSubmit={(v) => run('sales.update', { notes: v.notes })} />}
      {act === 'dispatch' && <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('sales.dispatchQty')}</h3>{o.lines.filter((l: any) => remaining(l) > 0).map((l: any) => <div key={l.id} className="flex items-center gap-2"><div className="min-w-0 flex-1 text-sm"><div className="truncate">{l.product_name} {l.grade}</div><div className="text-xs text-muted">{t('sales.remaining')}: {kgf(remaining(l))}</div></div><input aria-label={l.product_name} inputMode="decimal" value={qty[l.id] ?? String(remaining(l) / 1000)} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })} className="min-h-11 w-24 rounded-2xl border border-line bg-white px-3 text-end" /></div>)}
        <Button className="w-full" disabled={op.busy} onClick={() => run('sales.dispatch', { deliveredAt: Date.now(), lines: o.lines.filter((l: any) => remaining(l) > 0).map((l: any) => ({ lineId: l.id, qtyG: kgToG(qty[l.id] ?? String(remaining(l) / 1000)) })).filter((x: any) => x.qtyG > 0) })}>{t('sales.confirmDispatch')}</Button><p className="text-xs text-muted">{t('sales.dispatchNote')}</p></Card>}
      {act === 'pay' && <Form fields={[{ name: 'amount', label: t('f.amount'), type: 'number', req: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURS, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base }, { name: 'method', label: t('f.method'), type: 'select', options: ['cash', 'bank', 'cheque', 'transfer'].map((m) => ({ value: m, label: t(`f.m_${m}`) })), half: true }, { name: 'date', label: t('f.date'), type: 'date', half: true }]}
        initial={{ currency: base, date: today(), amount: String(o.outstanding_millimes / 1000) }} submit={t('sales.takePayment')} busy={op.busy} onSubmit={(v) => run('sales.pay', { amountMillimes: moneyToM(v.amount), currency: v.currency, fxRate: v.currency === base ? 1 : num(v.fx), method: v.method, paidAt: dateToMs(v.date) })} />}
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Printer size={16} aria-hidden />{t('sales.documents')}</h3>
      <div className="grid grid-cols-2 gap-2"><Button variant="ghost" onClick={() => print('quotation')}>{t('doc.quotation')}</Button><Button variant="ghost" onClick={() => print('order')}>{t('doc.order')}</Button><Button variant="ghost" disabled={!o.deliveries.length} onClick={() => print('delivery')}>{t('doc.delivery')}</Button><Button variant="ghost" disabled={!o.invoice_no} onClick={() => print('invoice')}>{t('doc.invoice')}</Button><Button variant="ghost" disabled={!o.payments.length} onClick={() => print('receipt')}>{t('doc.receipt')}</Button></div>
      {o.deliveries.length > 0 && <><h3 className="text-sm font-semibold">{t('sales.deliveries')}</h3>{o.deliveries.map((x: any) => <div key={x.id} className="space-y-0.5 text-sm"><div className="flex items-center justify-between"><span>{x.delivery_no} · {fmtDate(x.delivered_at, lang)}</span><span className="flex items-center gap-2"><IconButton icon={Printer} label={t('doc.delivery')} onClick={() => print('delivery', { deliveryId: x.id })} /><IconButton icon={Undo2} tone="danger" label={t('common.undo')} onClick={() => window.confirm(t('common.confirmUndo')) && run('delivery.void', { deliveryId: x.id })} /></span></div><div className="text-xs text-muted">{x.legs.map((g: any) => `${g.lot_number}: ${fmtKg(g.qty_g, lang)}`).join(' · ')}</div></div>)}</>}
      <PaymentList payments={o.payments} refType="order" base={base} onChanged={async () => { await d.reload(); onChanged(); }} onPrint={(p) => print('receipt', { paymentId: p.id })} />
      <DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={async () => { const r = await op.run('sales.delete', { orderId: id }); if (r.state === 'confirmed') { onChanged(); onClose(); } }}>{t('common.remove')}</DangerButton>
    </div></Sheet>
  );
}
void call;
