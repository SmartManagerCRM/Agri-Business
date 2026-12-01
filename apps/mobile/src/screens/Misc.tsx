import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Download, Eraser, Printer, Send, Sparkles, X } from 'lucide-react';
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
const CHIPS = ['c_avg', 'c_value', 'q_stock', 'c_profit', 'c_receivables', 'c_purchases', 'c_sales', 'c_expenses', 'q_margins', 'q_attention', 'c_losses', 'c_crates', 'c_market', 'q_old_lots'];
const FILL = ['f_margin', 'f_target'];

/** One conversation shared by the floating bubble and the full-page screen, kept while the app is open. */
const chat = { msgs: [] as Msg[], ctx: null as any, busy: false, subs: new Set<() => void>(), snap: { msgs: [] as Msg[], busy: false } };
const emit = () => { chat.snap = { msgs: chat.msgs, busy: chat.busy }; chat.subs.forEach((f) => f()); };
export const resetChat = () => { chat.msgs = []; chat.ctx = null; chat.busy = false; emit(); };
function useChat() { return useSyncExternalStore((f) => { chat.subs.add(f); return () => { chat.subs.delete(f); }; }, () => chat.snap); }
async function sendChat(text: string, lang: string, errText: (code: string) => string) {
  if (!text.trim() || chat.busy) return; chat.msgs = [...chat.msgs, { from: 'me', text }]; chat.busy = true; emit();
  try { const data = await call<any>('/v1/assistant', { method: 'POST', body: JSON.stringify({ q: text, lang, ctx: chat.ctx }) }); chat.msgs = [...chat.msgs, { from: 'bot', data }]; if (data.ctx) chat.ctx = data.ctx; }
  catch (e) { chat.msgs = [...chat.msgs, { from: 'bot', text: errText(e instanceof ApiError ? e.code : 'server_error') }]; }
  finally { chat.busy = false; emit(); }
}

export function AssistantChat({ panel = false }: { panel?: boolean }) {
  const { t } = useTranslation(); const lang = useLang(); const { msgs, busy } = useChat(); const [q, setQ] = useState('');
  const end = useRef<HTMLDivElement>(null); const input = useRef<HTMLInputElement>(null);
  useEffect(() => { end.current?.scrollIntoView?.({ behavior: 'smooth', block: 'end' }); }, [msgs, busy]);
  const ask = (text: string) => { setQ(''); void sendChat(text, lang, (code) => t(`errors.${code}`, { defaultValue: t('errors.server_error') })); };
  const bubble = (d: any) => (
    <div className="space-y-2">
      <p className="whitespace-pre-line leading-relaxed">{d.text}</p>
      {d.table && <div className="no-scrollbar -mx-1 overflow-x-auto"><table className="w-full min-w-max text-start text-[13px]"><thead><tr>{d.table.cols.map((c: string, i: number) => <th key={i} className="whitespace-nowrap bg-mist px-2.5 py-1.5 text-start text-[11px] font-bold uppercase tracking-wide text-forest/80 first:rounded-s-lg last:rounded-e-lg">{c}</th>)}</tr></thead>
        <tbody>{d.table.rows.map((r: string[], i: number) => <tr key={i} className="border-b border-line/60 last:border-0">{r.map((c, k) => <td key={k} className={`whitespace-nowrap px-2.5 py-2 ${k === 0 ? 'font-semibold text-ink' : 'tabular-nums text-forest'}`}>{c}</td>)}</tr>)}</tbody></table></div>}
      {d.kind === 'forecast' && <Badge tone="warn">{t('asst.forecastTag')}</Badge>}
      {d.note && <p className="text-xs text-muted">{d.note}</p>}
      {d.intent === 'unknown' && <div className="flex flex-wrap gap-2 pt-1">{CHIPS.slice(0, 6).map((s) => <button key={s} className="press rounded-full bg-leaf-soft px-3 py-1.5 text-xs font-semibold text-forest" onClick={() => ask(t(`asst.${s}`))}>{t(`asst.${s}`)}</button>)}</div>}
    </div>
  );
  const fill = (s: string) => { setQ(t(`asst.${s}`)); input.current?.focus(); };
  return (
    <div className={`flex flex-col gap-3 ${panel ? 'h-full min-h-0' : 'min-h-full'}`}>
      {!panel && <div className="bg-hero relative overflow-hidden rounded-3xl p-4 text-white shadow-float"><div className="flex items-center gap-3"><span className="grid size-11 place-items-center rounded-2xl bg-white/15"><Sparkles size={22} aria-hidden /></span><div className="min-w-0"><div className="text-[15px] font-bold">{t('nav.assistant')}</div><p className="text-xs leading-snug text-mint/85">{t('asst.note')}</p></div></div></div>}
      <div className={`space-y-3 ${panel ? 'min-h-0 flex-1 overflow-y-auto pe-1' : 'flex-1'}`} aria-live="polite">
        {msgs.length === 0 && <><p className="text-xs text-muted">{panel ? t('asst.note') : t('asst.hint')}</p>
          <div className="flex flex-wrap gap-2">{CHIPS.map((s) => <button key={s} className="press rounded-2xl bg-white px-3.5 py-2.5 text-start text-sm font-medium text-ink shadow-card ring-1 ring-forest/[.04]" onClick={() => ask(t(`asst.${s}`))}>{t(`asst.${s}`)}</button>)}
            {FILL.map((s) => <button key={s} className="press rounded-2xl bg-leaf-soft px-3.5 py-2.5 text-start text-sm font-semibold text-forest" onClick={() => fill(s)}>{t(`asst.${s}`)}</button>)}</div></>}
        {msgs.map((m, i) => <div key={i} className={`max-w-[94%] rounded-3xl px-4 py-3 text-sm ${m.from === 'me' ? 'ms-auto rounded-ee-lg bg-brand text-white' : 'rounded-es-lg bg-white shadow-card ring-1 ring-forest/[.04]'}`}>{m.text ?? bubble(m.data)}</div>)}
        {busy && <div className="flex max-w-[60%] items-center gap-2 rounded-3xl bg-white px-4 py-3 text-sm text-muted shadow-card"><span className="size-3 animate-pulse rounded-full bg-leaf" aria-hidden />{t('asst.thinking')}</div>}
        <div ref={end} />
      </div>
      {msgs.length > 0 && <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">{FILL.map((s) => <button key={s} className="press shrink-0 rounded-full bg-leaf-soft px-3 py-1.5 text-xs font-semibold text-forest" onClick={() => fill(s)}>{t(`asst.${s}`)}</button>)}{CHIPS.slice(0, 7).map((s) => <button key={s} className="press shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-medium text-ink ring-1 ring-line" onClick={() => ask(t(`asst.${s}`))}>{t(`asst.${s}`)}</button>)}</div>}
      <form className={`flex items-end gap-2 pt-1 ${panel ? '' : 'sticky bottom-0 bg-gradient-to-t from-mist via-mist to-transparent pb-1'}`} onSubmit={(e) => { e.preventDefault(); ask(q); }}><div className="flex-1"><Field ref={input} label={t('asst.ask')} value={q} onChange={(e) => setQ(e.target.value)} /></div><Button type="submit" disabled={busy || !q.trim()} aria-label={t('asst.send')} className="mb-0.5 grid size-12 place-items-center !p-0"><Send size={18} aria-hidden /></Button></form>
    </div>
  );
}
export const Assistant = () => <AssistantChat />;

/** Floating chat bubble, available on every screen: opens the assistant in a panel without leaving the current page. */
export function AssistantBubble() {
  const { t } = useTranslation(); const [open, setOpen] = useState(false); const { msgs } = useChat();
  useEffect(() => { if (!open) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open]);
  return (
    <>
      {!open && <button type="button" onClick={() => setOpen(true)} aria-label={t('nav.assistant')} title={t('nav.assistant')} className="press fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] end-4 z-10 grid size-14 place-items-center rounded-full bg-brand text-white shadow-float ring-4 ring-white/70"><Sparkles size={24} aria-hidden />{msgs.length === 0 && <span className="absolute -end-0.5 -top-0.5 size-3.5 animate-pulse rounded-full bg-gold ring-2 ring-white" aria-hidden />}</button>}
      {open && <div className="fixed inset-0 z-30 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={t('nav.assistant')}>
        <button className="backdrop-in flex-1 bg-forest/45 backdrop-blur-[2px]" onClick={() => setOpen(false)} aria-label={t('common.cancel')} />
        <div className="sheet-in mx-auto flex h-[88%] w-full max-w-3xl flex-col rounded-t-[28px] bg-paper shadow-2xl">
          <div className="flex justify-center pt-2.5"><span className="h-1.5 w-11 rounded-full bg-forest/15" aria-hidden /></div>
          <div className="flex items-center gap-3 px-5 pb-2 pt-2"><span className="grid size-10 place-items-center rounded-2xl bg-brand text-white"><Sparkles size={20} aria-hidden /></span><h2 className="min-w-0 flex-1 truncate text-lg font-bold tracking-tight text-forest">{t('nav.assistant')}</h2>
            {msgs.length > 0 && <button onClick={resetChat} aria-label={t('asst.clear')} title={t('asst.clear')} className="press grid size-10 place-items-center rounded-full bg-mist text-muted"><Eraser size={17} aria-hidden /></button>}
            <button onClick={() => setOpen(false)} aria-label={t('common.cancel')} className="press grid size-10 place-items-center rounded-full bg-mist text-muted"><X size={18} aria-hidden /></button></div>
          <div className="min-h-0 flex-1 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-1"><AssistantChat panel /></div>
        </div></div>}
    </>
  );
}
