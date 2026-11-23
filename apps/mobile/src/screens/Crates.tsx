import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Container, Pencil, Printer, ScanLine, Trash2 } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg } from '../lib/format';
import { crateLabelsHtml, printHtml, qrSvg } from '../lib/print';
import { kgToG } from '../lib/units';
import { AddBar, Badge, Button, DangerButton, Empty, ErrorNote, Form, ListItem, OutcomeBanner, Select, Sheet, Spinner } from '../ui/kit';
import { ScanSheet } from '../ui/Scanner';

const STATUSES = ['empty', 'occupied', 'reserved', 'cleaning', 'damaged', 'maintenance', 'lost'];
const tone = (s: string) => (s === 'occupied' ? 'ok' : s === 'empty' ? 'neutral' : s === 'damaged' || s === 'lost' ? 'bad' : 'warn') as 'ok' | 'neutral' | 'bad' | 'warn';

export function Crates() {
  const { t, i18n } = useTranslation(); const lang = useLang(); const op = useOp();
  const nav = useNav(); const [status, setStatus] = useState(STATUSES.includes(nav.arg ?? '') ? nav.arg! : ''); const list = useGet<any[]>(`/v1/crates${status ? `?status=${status}` : ''}`, [status]);
  const types = useOptions('/v1/crate-types', (c) => `${c.name} (${fmtKg(c.max_g, lang)} ${t('common.kg')})`); const locs = useOptions('/v1/locations', (l) => l.label);
  const [sheet, setSheet] = useState<'new' | null>(null); const [scan, setScan] = useState(false); const [crate, setCrate] = useState<any | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const rows = list.data ?? [];
  const kgf = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  async function create(v: Record<string, string>) {
    const o = await op.run('crate.create', { typeId: v.type, count: Math.max(1, Math.round(Number(v.count) || 1)), locationId: v.loc || undefined });
    if (o.state === 'confirmed') { await list.reload(); setSheet(null); if (confirm(t('crates.printNow'))) await printHtml(t('crates.labels'), crateLabelsHtml(o.result.crates.map((c: any) => ({ code: c.code, type_name: types.rows.find((x) => x.id === v.type)?.name })), kgf), i18n.language === 'ar'); }
  }
  async function onScan(code: string) { setScan(false); try { setCrate(await call(`/v1/crates/by-code/${encodeURIComponent(code)}`)); } catch { setMsg(t('crates.unknownCode', { code })); } }
  const printAll = () => printHtml(t('crates.labels'), crateLabelsHtml(rows.map((c) => ({ ...c, type_name: c.type_name })), kgf), i18n.language === 'ar');
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2.5">
        <Button className="flex items-center justify-center gap-2" onClick={() => setScan(true)}><ScanLine size={18} aria-hidden />{t('scan.title')}</Button>
        <Button variant="outline" className="flex items-center justify-center gap-2" onClick={printAll} disabled={!rows.length}><Printer size={18} aria-hidden />{t('crates.labels')}</Button>
      </div>
      <AddBar onClick={() => { op.reset(); setSheet('new'); }}>{t('crates.new')}</AddBar>
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-1">{['', ...STATUSES].map((s) => <button key={s} onClick={() => setStatus(s)} className={`press min-h-9 whitespace-nowrap rounded-full px-3.5 text-xs font-semibold ${status === s ? 'bg-forest text-white shadow-md shadow-forest/25' : 'bg-white text-forest ring-1 ring-line'}`}>{s ? t(`crates.s_${s}`) : t('f.all')}</button>)}</div>
      {msg && <ErrorNote>{msg}</ErrorNote>}
      {list.error && !list.data && <ErrorNote>{t(`errors.${list.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
      {list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty icon={Container}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{rows.map((c) => (
        <li key={c.id}><ListItem icon={Container} tone={c.status === 'occupied' ? 'green' : c.status === 'empty' ? 'neutral' : c.status === 'damaged' || c.status === 'lost' ? 'rose' : 'gold'} onClick={() => { op.reset(); setCrate(c); }}
          title={<span className="flex items-center justify-between gap-2"><span>{c.code}</span><Badge tone={tone(c.status)}>{t(`crates.s_${c.status}`)}</Badge></span>}
          subtitle={c.product_name ? `${c.product_name} · ${c.lot_number}` : c.location_label ?? '—'}
          badges={<div className="w-full"><div className="h-2 overflow-hidden rounded-full bg-mist"><div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, (c.net_g / c.max_g) * 100)}%` }} /></div><div className="mt-1 flex justify-between text-[11px] text-muted"><span>{kgf(c.net_g)} / {kgf(c.max_g)}</span><span>{c.location_label ?? '—'}</span></div></div>} /></li>))}</ul>}
      {scan && <ScanSheet onCode={onScan} onClose={() => setScan(false)} />}
      {sheet === 'new' && <Sheet title={t('crates.new')} onClose={() => setSheet(null)}><Form fields={[{ name: 'type', label: t('crates.type'), type: 'select', options: types.options, req: true }, { name: 'count', label: t('crates.count'), type: 'number', req: true }, { name: 'loc', label: t('f.location'), type: 'select', options: [{ value: '', label: '—' }, ...locs.options] }]} initial={{ count: '10' }} submit={t('crates.create')} onSubmit={create} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} /></Sheet>}
      {crate && <CrateSheet crate={crate} locs={locs.options} onClose={() => setCrate(null)} onChanged={async (c) => { await list.reload(); setCrate((cur: any) => (cur && c ? c : null)); }}   /* never re-open a sheet the user already closed */ />}
    </div>
  );
}

function CrateSheet({ crate, locs, onClose, onChanged }: { crate: any; locs: { value: string; label: string }[]; onClose: () => void; onChanged: (c: any) => void }) {
  const { t, i18n } = useTranslation(); const lang = useLang(); const op = useOp(); const [act, setAct] = useState<string | null>(null); const types = useOptions('/v1/crate-types', (c) => `${c.name} (${fmtKg(c.max_g, lang)} ${t('common.kg')})`);
  const mov = useGet<any[]>(`/v1/crates/${crate.id}/movements`); const kgf = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  const loose = useGet<any[]>(act === 'load' ? '/v1/inventory' : null);
  const sources = useMemo(() => (loose.data ?? []).filter((r) => !r.crate_id && r.pack_format === 'bulk' && (!crate.location_id || r.location_id === crate.location_id) && (crate.net_g === 0 || (r.lot_id === crate.lot_id && r.grade === crate.grade))), [loose.data, crate]);
  async function run(kind: string, payload: Record<string, unknown>) { const o = await op.run(kind, payload); if (o.state === 'confirmed') { const fresh = await call(`/v1/crates/by-code/${encodeURIComponent(crate.code)}`); await mov.reload(); setAct(null); onChanged(fresh); } }
  const free = crate.max_g - crate.net_g;
  return (
    <Sheet title={crate.code} onClose={onClose}>
      <div className="space-y-3">
        <div className="flex items-start gap-4"><div className="size-28 shrink-0 rounded-xl bg-white p-1" dangerouslySetInnerHTML={{ __html: qrSvg(crate.code) }} role="img" aria-label={`QR ${crate.code}`} />
          <div className="space-y-1 text-sm"><Badge tone={tone(crate.status)}>{t(`crates.s_${crate.status}`)}</Badge><div>{kgf(crate.net_g)} / {kgf(crate.max_g)}</div><div className="text-muted">{crate.type_name}</div><div>{crate.location_label ?? '—'}</div>{crate.product_name && <div className="font-medium">{crate.product_name} · {crate.lot_number} · {crate.grade}</div>}{crate.loaded_at && <div className="text-xs text-muted">{t('crates.loadedAt')} {fmtDate(crate.loaded_at, lang)}</div>}</div></div>
        <div className="grid grid-cols-3 gap-2">
          <Button variant="ghost" disabled={!['empty', 'occupied'].includes(crate.status) || free <= 0} onClick={() => setAct('load')}>{t('crates.load')}</Button>
          <Button variant="ghost" disabled={crate.net_g <= 0} onClick={() => setAct('unload')}>{t('crates.unload')}</Button>
          <Button variant="ghost" disabled={['lost', 'damaged'].includes(crate.status)} onClick={() => setAct('transfer')}>{t('crates.transfer')}</Button>
          <Button variant="ghost" onClick={() => setAct('status')}>{t('crates.setStatus')}</Button>
          <Button variant="ghost" disabled={crate.status !== 'cleaning'} onClick={() => run('crate.cleaned', { crateId: crate.id })}>{t('crates.cleaned')}</Button>
          <Button variant="ghost" onClick={() => setAct('edit')}><Pencil size={16} className="mx-auto" aria-label={t('common.edit')} /></Button>
          <Button variant="ghost" onClick={() => printHtml(crate.code, crateLabelsHtml([crate], kgf), i18n.language === 'ar')}><Printer size={16} className="mx-auto" aria-label={t('crates.labels')} /></Button>
        </div>
        <OutcomeBanner o={op.outcome} />
        {act === 'edit' && <Form fields={[{ name: 'typeId', label: t('crates.type'), type: 'select', options: types.options }, { name: 'maxKg', label: t('crates.maxKg'), type: 'number', req: true }, { name: 'notes', label: t('f.notes'), type: 'textarea' }]} initial={{ typeId: crate.type_id, maxKg: String(crate.max_g / 1000), notes: crate.notes ?? '' }} submit={t('common.save')} busy={op.busy}
          onSubmit={(v) => run('crate.update', { crateId: crate.id, typeId: v.typeId, maxG: kgToG(v.maxKg), notes: v.notes })} />}
        {act === 'load' && (loose.loading ? <Spinner /> : sources.length === 0 ? <Empty>{t('crates.noLooseStock')}</Empty> : <Form fields={[{ name: 'src', label: t('crates.fromStock'), type: 'select', options: sources.map((r) => ({ value: r.bucket_key, label: `${r.product_name} · ${r.lot_number} · ${r.grade} · ${kgf(r.qty_g)}` })) }, { name: 'qty', label: t('f.qtyKg'), type: 'number', req: true, hint: `${t('crates.free')}: ${kgf(free)}` }]}
          submit={t('crates.load')} busy={op.busy} onSubmit={(v) => { const r = sources.find((x) => x.bucket_key === v.src)!; return run('crate.load', { crateId: crate.id, productId: r.product_id, lotId: r.lot_id, grade: r.grade, fromLocationId: r.location_id, qtyG: kgToG(v.qty) }); }} />)}
        {act === 'unload' && <Form fields={[{ name: 'qty', label: t('f.qtyKg'), type: 'number', hint: t('crates.allIfEmpty') }, { name: 'to', label: t('f.toLocation'), type: 'select', options: [{ value: '', label: t('crates.sameLocation') }, ...locs] }]} submit={t('crates.unload')} busy={op.busy} onSubmit={(v) => run('crate.unload', { crateId: crate.id, qtyG: v.qty ? kgToG(v.qty) : undefined, toLocationId: v.to || undefined })} />}
        {act === 'transfer' && <Form fields={[{ name: 'to', label: t('f.toLocation'), type: 'select', options: locs.filter((l) => l.value !== crate.location_id), req: true }]} submit={t('crates.transfer')} busy={op.busy} onSubmit={(v) => run('crate.transfer', { crateId: crate.id, toLocationId: v.to })} />}
        {act === 'status' && <Form fields={[{ name: 'status', label: t('f.status'), type: 'select', options: ['empty', 'reserved', 'cleaning', 'maintenance', 'damaged', 'lost'].map((s) => ({ value: s, label: t(`crates.s_${s}`) })) }, { name: 'note', label: t('f.notes') },
          ...(crate.net_g > 0 ? [{ name: 'writeOff', label: t('crates.writeOff'), type: 'select' as const, options: [{ value: '', label: t('common.no') }, { value: '1', label: t('common.yes') }], hint: t('crates.writeOffHint') }] : [])]} submit={t('common.save')} busy={op.busy}
          onSubmit={(v) => run('crate.status', { crateId: crate.id, status: v.status, note: v.note || undefined, writeOff: v.writeOff === '1' })} />}
        <DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} disabled={crate.net_g > 0} onConfirm={async () => { const o = await op.run('crate.delete', { crateId: crate.id }); if (o.state === 'confirmed') { onChanged(null); onClose(); } }}>{t('common.remove')}</DangerButton>
        <h3 className="text-sm font-semibold">{t('crates.history')}</h3>
        {(mov.data ?? []).length === 0 ? <Empty>{t('common.none')}</Empty> : <ul className="space-y-1">{(mov.data ?? []).slice(0, 25).map((m, i) => <li key={i} className="flex justify-between gap-2 text-xs"><span>{fmtDate(m.at, lang)} · {t(`crates.m_${m.kind.split(':')[0]}`, { defaultValue: m.kind })}{m.to_label ? ` → ${m.to_label}` : ''}</span><span className="tabular-nums text-muted">{m.qty_g ? kgf(m.qty_g) : ''}</span></li>)}</ul>}
      </div>
    </Sheet>
  );
}
export { Select };
