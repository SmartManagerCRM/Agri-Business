import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Download, Printer, Send } from 'lucide-react';
import { ApiError, call, callText } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { DAY } from '../lib/units';
import { escapeHtml, printHtml, shareFile } from '../lib/print';
import { Badge, Button, Card, Empty, ErrorNote, Field, Select, Spinner } from '../ui/kit';

/* ---------------- Reports ---------------- */
export function Reports() {
  const { t, i18n } = useTranslation(); const names = useGet<string[]>('/v1/reports'); const [p, setP] = useState('year'); const [busy, setBusy] = useState(''); const [err, setErr] = useState<string | null>(null);
  const range = () => { const now = Date.now(), d = new Date(); return `from=${p === 'month' ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) : p === 'quarter' ? now - 90 * DAY : p === 'year' ? now - 365 * DAY : 0}&to=${now}`; };
  async function csv(n: string) { setBusy(n + 'c'); setErr(null); try { await shareFile(`smartmanager-${n}.csv`, await callText(`/v1/reports/${n}?format=csv&${range()}`)); } catch (e) { setErr(t(`errors.${e instanceof ApiError ? e.code : 'server_error'}`, { defaultValue: t('errors.server_error') })); } finally { setBusy(''); } }
  async function print(n: string) {
    setBusy(n + 'p'); setErr(null);
    try { const r: any = await call(`/v1/reports/${n}?${range()}`); const e = escapeHtml; await printHtml(t(`rep.${n}`), `<div class="brand"><h1>${e(t(`rep.${n}`))}</h1><div class="muted">${e(new Date().toISOString().slice(0, 10))}</div></div><table><thead><tr>${r.columns.map((c: string) => `<th>${e(c)}</th>`).join('')}</tr></thead><tbody>${r.rows.map((row: any[]) => `<tr>${row.map((c) => `<td>${e(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`, i18n.language === 'ar'); }
    catch (x) { setErr(t(`errors.${x instanceof ApiError ? x.code : 'server_error'}`, { defaultValue: t('errors.server_error') })); } finally { setBusy(''); }
  }
  return (
    <div className="space-y-3"><Select label={t('dashboard.period')} value={p} onChange={(e) => setP(e.target.value)} options={['month', 'quarter', 'year', 'all'].map((k) => ({ value: k, label: t(`dashboard.p_${k}`) }))} /><p className="text-xs text-muted">{t('rep.hint')}</p>{err && <ErrorNote>{err}</ErrorNote>}
      {!names.data ? <Spinner /> : names.data.map((n) => <Card key={n} className="flex items-center justify-between gap-2"><span className="font-medium">{t(`rep.${n}`)}</span><span className="flex gap-2"><Button variant="ghost" className="!min-h-10 !px-3" disabled={!!busy} onClick={() => csv(n)} aria-label={`${t('rep.csv')} ${t(`rep.${n}`)}`}><Download size={16} aria-hidden /></Button><Button variant="ghost" className="!min-h-10 !px-3" disabled={!!busy} onClick={() => print(n)} aria-label={`${t('rep.print')} ${t(`rep.${n}`)}`}><Printer size={16} aria-hidden /></Button></span></Card>)}</div>
  );
}

/* ---------------- Notifications ---------------- */
export function Notifications() {
  const { t } = useTranslation(); const lang = useLang(); const n = useGet<any>('/v1/notifications'); const nav = useNav();
  const M = (v: number) => fmtMoney(v, lang); const text = (i: any): string => String(t(`notif.${i.kind}`, { ...i.params, amount: i.params.amount != null ? M(i.params.amount) : '', target: i.params.target != null ? M(i.params.target) : '', price: i.params.price != null ? M(i.params.price) : '', defaultValue: i.kind }));
  const go: Record<string, string> = { temperature_out_of_range: 'coldrooms', capacity_high: 'warehouses', storage_deadline_near: 'inventory', storage_deadline_passed: 'inventory', price_target_reached: 'market', payable_due: 'finance', payable_overdue: 'finance', receivable_overdue: 'finance' };
  async function read(id: number) { await call(`/v1/notifications/${id}/read`, { method: 'POST', body: '{}' }); await n.reload(); }
  async function readAll() { await call('/v1/notifications/read-all', { method: 'POST', body: '{}' }); await n.reload(); }
  if (!n.data) return <Spinner />; const items: any[] = n.data.items;
  return (
    <div className="space-y-3">{items.length > 0 && <Button variant="ghost" className="w-full" onClick={readAll}>{t('notif.markAll')} ({n.data.unread})</Button>}
      {items.length === 0 ? <Empty><Bell className="mx-auto mb-2" aria-hidden />{t('notif.none')}</Empty> : items.map((i) => <Card key={i.id} className={`flex items-start gap-3 ${i.read_at === null ? 'ring-2 ring-gold/60' : ''}`}><span className={`mt-1 size-2.5 shrink-0 rounded-full ${i.severity === 'critical' ? 'bg-danger' : i.severity === 'warning' ? 'bg-gold' : 'bg-fresh'}`} aria-hidden />
        <div className="min-w-0 flex-1"><button type="button" className="press block text-start text-sm font-medium" onClick={() => { void read(i.id); if (go[i.kind]) nav.go(go[i.kind]); }}>{text(i)}</button><div className="mt-1 flex items-center gap-2 text-xs text-muted"><span>{fmtDate(i.created_at, lang)}</span><Badge tone={i.severity === 'critical' ? 'bad' : i.severity === 'warning' ? 'warn' : 'info'}>{t(`notif.sev_${i.severity}`)}</Badge></div></div>
        <div className="flex flex-col gap-1"><button className="text-xs font-semibold text-leaf" onClick={() => { void read(i.id); if (go[i.kind]) nav.go(go[i.kind]); }}>{t('notif.open')}</button>{i.read_at === null && <button className="text-xs text-muted" onClick={() => read(i.id)}>{t('notif.markRead')}</button>}</div></Card>)}</div>
  );
}

/* ---------------- Assistant ---------------- */
interface Msg { from: 'me' | 'bot'; text?: string; data?: any }
export function Assistant() {
  const { t } = useTranslation(); const lang = useLang(); const [msgs, setMsgs] = useState<Msg[]>([]); const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const kg = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`; const M = (n: number | null) => (n === null ? '—' : fmtMoney(n, lang));
  async function ask(text: string) {
    if (!text.trim()) return; setMsgs((m) => [...m, { from: 'me', text }]); setQ(''); setBusy(true);
    try { const data = await call('/v1/assistant', { method: 'POST', body: JSON.stringify({ q: text }) }); setMsgs((m) => [...m, { from: 'bot', data }]); }
    catch (e) { setMsgs((m) => [...m, { from: 'bot', text: t(`errors.${e instanceof ApiError ? e.code : 'server_error'}`, { defaultValue: t('errors.server_error') }) }]); } finally { setBusy(false); }
  }
  const render = (d: any) => {
    const who = d.product ? d.product.name : t('asst.allProducts');
    switch (d.intent) {
      case 'stock': return <p>{t('asst.stock', { product: who, qty: kg(d.qty_g), tons: fmtKg(d.qty_g, lang).replace(/,/g, ''), lots: d.lots })} ({(d.qty_g / 1_000_000).toFixed(2)} {t('common.tons')})</p>;
      case 'locations': return d.places.length === 0 ? <p>{t('asst.noStock', { product: who })}</p> : <div><p>{t('asst.where', { product: who, qty: kg(d.total_g) })}</p><ul className="mt-1 list-disc ps-5">{d.places.map((p: any) => <li key={p.location}>{p.location}: {kg(p.qty_g)}{p.crates ? ` · ${p.crates} ${t('nav.crates')}` : ''}</li>)}</ul></div>;
      case 'acquisition_cost': return <p>{t('asst.cost', { product: who, total: M(d.total_cost), perKg: M(d.cost_per_kg), qty: kg(d.qty_g) })}</p>;
      case 'old_lots': return d.lots.length === 0 ? <p>{t('asst.noOld', { days: d.days })}</p> : <div><p>{t('asst.old', { days: d.days })}</p><ul className="mt-1 list-disc ps-5">{d.lots.map((l: any) => <li key={l.lot}>{l.lot} · {l.product} · {kg(l.qty_g)} · {t('f.ageDays', { n: l.age_days })}</li>)}</ul></div>;
      case 'profit_at_price': return d.cost_per_kg === null ? <p>{t('asst.noStock', { product: who })}</p> : <div><p>{t('asst.profit', { product: who, price: M(d.price_per_kg), profit: M(d.profit), margin: M(d.margin_per_kg), cost: M(d.cost_per_kg), qty: kg(d.stock_g) })} <Badge tone="warn">{t('common.forecast')}</Badge></p></div>;
      case 'margins': return <div>{[['realised', d.realised, 'common.actual'], ['estimated', d.estimated, 'common.forecast']].map(([k, rows, lab]: any) => rows.length > 0 && <div key={k} className="mb-1"><b>{t(`asst.m_${k}`)}</b> <Badge tone={k === 'realised' ? 'ok' : 'warn'}>{t(lab)}</Badge><ul className="list-disc ps-5">{rows.map((r: any) => <li key={r.name}>{r.name}: {M(r.margin_per_kg)}/{t('common.kg')}</li>)}</ul></div>)}{d.realised.length === 0 && d.estimated.length === 0 && <p>{t('asst.noMargins')}</p>}</div>;
      case 'attention': return d.products.length === 0 && d.alerts.length === 0 ? <p>{t('asst.allGood')}</p> : <div><ul className="list-disc ps-5">{d.products.map((p: any) => <li key={p.name}>{p.name}: {t(`rec.${p.action}`)} ({t(`rec.why_${p.reason}`)})</li>)}{d.alerts.map((a: any, i: number) => <li key={i}>{String(t(`notif.${a.kind}`, { ...a.params, amount: a.params.amount != null ? M(a.params.amount) : '', target: a.params.target != null ? M(a.params.target) : '', price: a.params.price != null ? M(a.params.price) : '', defaultValue: a.kind }))}</li>)}</ul></div>;
      default: return <div><p>{t('asst.unknown')}</p><div className="mt-2 flex flex-wrap gap-2">{d.suggestions?.map((s: string) => <button key={s} className="rounded-full bg-mint px-3 py-1.5 text-xs font-semibold text-forest" onClick={() => ask(t(`asst.q_${s}`))}>{t(`asst.q_${s}`)}</button>)}</div></div>;
    }
  };
  const chips = ['stock', 'locations', 'acquisition_cost', 'margins', 'old_lots', 'profit_at_price', 'attention'];
  return (
    <div className="flex min-h-full flex-col gap-3"><p className="text-xs text-muted">{t('asst.note')}</p>
      <div className="flex-1 space-y-2" aria-live="polite">{msgs.length === 0 && <div className="flex flex-wrap gap-2">{chips.map((s) => <button key={s} className="rounded-full bg-white px-3 py-2 text-start text-sm shadow-card" onClick={() => ask(t(`asst.q_${s}`))}>{t(`asst.q_${s}`)}</button>)}</div>}
        {msgs.map((m, i) => <div key={i} className={`max-w-[92%] rounded-2xl px-4 py-2.5 text-sm ${m.from === 'me' ? 'ms-auto bg-forest text-white' : 'bg-white shadow-card'}`}>{m.text ?? render(m.data)}</div>)}{busy && <Spinner />}</div>
      <form className="sticky bottom-0 flex items-end gap-2 bg-paper pt-2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}><div className="flex-1"><Field label={t('asst.ask')} value={q} onChange={(e) => setQ(e.target.value)} /></div><Button type="submit" className="mb-0.5 grid size-12 place-items-center !p-0" aria-label={t('asst.send')} disabled={busy}><Send size={18} aria-hidden /></Button></form></div>
  );
}
