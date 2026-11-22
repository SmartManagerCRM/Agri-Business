import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ScanLine } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOp, useOptions } from '../lib/hooks';
import { fmtKg, fmtMoney } from '../lib/format';
import { dateToMs, kgToG, num, today } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Field, OutcomeBanner, Select, Spinner, TextArea } from '../ui/kit';
import { ScanSheet } from '../ui/Scanner';

/** Reception & quality control: what arrived, what was accepted/rejected/damaged, its grade, and where it goes (loose or into crates). */
export function Reception() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const nav = useNav();
  const lots = useGet<any[]>('/v1/purchases'); const grades = useOptions('/v1/grades', (g) => g.name, (g) => g.name); const locs = useOptions('/v1/locations', (l) => l.label);
  const crates = useGet<any[]>('/v1/crates?status=empty');
  const open = (lots.data ?? []).filter((l) => l.received_g < l.gross_g || l.id === nav.arg);
  const [lotId, setLotId] = useState(nav.arg ?? ''); const lot = open.find((l) => l.id === lotId) ?? open[0];
  const [f, setF] = useState({ received: '', measured: '', crateCount: '', accepted: '', rejected: '', damaged: '', grade: 'A', loc: '', date: today(), notes: '' });
  const [useCrates, setUseCrates] = useState(false); const [picked, setPicked] = useState<string[]>([]); const [scan, setScan] = useState(false); const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const remaining = lot ? Math.max(0, lot.gross_g - lot.received_g) : 0;
  const received = kgToG(f.received || String(remaining / 1000)), accepted = kgToG(f.accepted || '0'), rejected = kgToG(f.rejected || '0'), damaged = kgToG(f.damaged || '0');
  const balance = Number.isFinite(received) ? received - accepted - rejected - damaged : NaN;
  const emptyCrates = crates.data ?? [];
  const plan = useMemo(() => { // fill the chosen crates one after another, up to each crate's capacity
    let left = Number.isFinite(accepted) ? accepted : 0; return picked.map((id) => { const c = emptyCrates.find((x) => x.id === id); const q = Math.min(left, c?.max_g ?? 0); left -= q; return { id, code: c?.code ?? id, q }; }).filter((p) => p.q > 0).concat(left > 0 ? [{ id: '', code: '', q: -left }] : []);
  }, [picked, accepted, emptyCrates]);
  const uncovered = plan.find((p) => p.q < 0);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!lot) return; if (!(received > 0) || balance !== 0) return setErr(t('f.massBalance'));
    if (!f.loc && !(useCrates && picked.length)) return setErr(t('f.chooseLocation')); if (useCrates && uncovered) return setErr(t('f.needMoreCrates'));
    const o = await op.run('reception.record', { lotId: lot.id, receivedG: received, measuredG: f.measured ? kgToG(f.measured) : undefined, cratesCount: f.crateCount ? Math.round(num(f.crateCount)) : undefined, acceptedG: accepted, rejectedG: rejected, damagedG: damaged,
      grade: f.grade, locationId: f.loc || undefined, inspectedAt: dateToMs(f.date), notes: f.notes || undefined, crates: useCrates && accepted > 0 ? plan.filter((p) => p.q > 0).map((p) => ({ crateId: p.id, qtyG: p.q })) : undefined });
    if (o.state === 'confirmed') { setF({ ...f, received: '', measured: '', crateCount: '', accepted: '', rejected: '', damaged: '', notes: '' }); setPicked([]); await lots.reload(); await crates.reload(); }
  }
  async function onScan(code: string) {
    setScan(false); 
    try { const c: any = await call(`/v1/crates/by-code/${encodeURIComponent(code)}`); if (c.status !== 'empty') return setErr(t('crates.notEmpty', { code: c.code })); setUseCrates(true); setPicked((p) => (p.includes(c.id) ? p : [...p, c.id])); if (!emptyCrates.find((x) => x.id === c.id)) await crates.reload(); } catch { setErr(t('crates.unknownCode', { code })); }
  }
  if (lots.loading && !lots.data) return <Spinner />;
  if (lots.error && !lots.data) return <ErrorNote>{t(`errors.${lots.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>;
  const done = op.outcome?.state === 'confirmed' ? <Card className="space-y-1 text-sm"><OutcomeBanner o={op.outcome} />{op.outcome.result.costPerKgMillimes != null && <div className="flex justify-between pt-1"><span className="text-muted">{t('f.costPerKgNet')}</span><b className="tabular-nums">{fmtMoney(op.outcome.result.costPerKgMillimes, lang)}</b></div>}</Card> : null;
  if (!open.length) return <div className="space-y-3">{done}<Empty>{t('f.nothingToReceive')}</Empty></div>;
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Select label={t('f.lot')} value={lot?.id ?? ''} onChange={(e) => { setLotId(e.target.value); setF({ ...f, received: '' }); }} options={open.map((l) => ({ value: l.id, label: `${l.lot_number} · ${l.product_name}` }))} />
      {lot && <Card className="flex flex-wrap items-center justify-between gap-2 text-sm"><span>{t('f.expected')}: <b>{fmtKg(remaining, lang)} {t('common.kg')}</b></span><Badge tone="info">{lot.supplier_name ?? '—'}</Badge></Card>}
      <div className="grid grid-cols-2 gap-3"><Field label={t('f.receivedKg')} inputMode="decimal" value={f.received} placeholder={String(remaining / 1000)} onChange={set('received')} /><Field label={t('f.measuredKg')} inputMode="decimal" value={f.measured} onChange={set('measured')} /></div>
      <div className="grid grid-cols-3 gap-3"><Field label={t('f.acceptedKg')} inputMode="decimal" value={f.accepted} onChange={set('accepted')} /><Field label={t('f.rejectedKg')} inputMode="decimal" value={f.rejected} onChange={set('rejected')} /><Field label={t('f.damagedKg')} inputMode="decimal" value={f.damaged} onChange={set('damaged')} /></div>
      <p role="status" className={`text-sm font-medium ${balance === 0 ? 'text-leaf' : 'text-danger'}`}>{balance === 0 ? t('f.balanced') : t('f.unbalanced', { kg: Number.isFinite(balance) ? fmtKg(balance, lang) : '?' })}</p>
      <div className="grid grid-cols-2 gap-3"><Select label={t('f.grade')} value={f.grade} onChange={set('grade')} options={grades.options.length ? grades.options : [{ value: 'A', label: 'A' }]} /><Field label={t('f.date')} type="date" value={f.date} onChange={set('date')} /></div>
      <Select label={t('f.location')} value={f.loc} onChange={set('loc')} options={[{ value: '', label: '—' }, ...locs.options]} />
      <Field label={t('f.crateCount')} inputMode="numeric" value={f.crateCount} onChange={set('crateCount')} hint={f.crateCount && received > 0 ? t('f.avgCrate', { kg: fmtKg(received / Math.max(1, num(f.crateCount)), lang) }) : undefined} />
      <label className="flex min-h-12 items-center gap-3 rounded-xl bg-white px-4"><input type="checkbox" className="size-5 accent-[#267A50]" checked={useCrates} onChange={(e) => setUseCrates(e.target.checked)} /><span className="text-sm font-medium">{t('f.loadIntoCrates')}</span></label>
      {useCrates && <Card className="space-y-2"><div className="flex items-center justify-between"><span className="text-sm font-semibold">{t('nav.crates')}</span><Button type="button" variant="ghost" className="!min-h-10 flex items-center gap-1.5" onClick={() => setScan(true)}><ScanLine size={16} aria-hidden />{t('scan.title')}</Button></div>
        {emptyCrates.length === 0 ? <Empty>{t('crates.noneEmpty')}</Empty> : <ul className="max-h-48 space-y-1 overflow-y-auto">{emptyCrates.map((c) => <li key={c.id}><label className="flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 accent-[#267A50]" checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} /><span className="text-sm">{c.code}</span><span className="ms-auto text-xs text-muted">{fmtKg(c.max_g, lang)} {t('common.kg')}</span></label></li>)}</ul>}
        {plan.length > 0 && <div className="rounded-lg bg-mint p-2 text-xs">{plan.filter((p) => p.q > 0).map((p) => `${p.code}: ${fmtKg(p.q, lang)} ${t('common.kg')}`).join(' · ')}{uncovered && <b className="block text-danger">{t('f.needMoreCrates')} ({fmtKg(-uncovered.q, lang)} {t('common.kg')})</b>}</div>}
      </Card>}
      <TextArea label={t('f.notes')} value={f.notes} onChange={set('notes')} />
      {err && <ErrorNote>{err}</ErrorNote>}{op.outcome?.state === 'confirmed' ? done : <OutcomeBanner o={op.outcome} />}
      <Button type="submit" className="w-full" disabled={op.busy}>{op.busy ? t('common.loading') : t('f.recordReception')}</Button>
      {scan && <ScanSheet onCode={onScan} onClose={() => setScan(false)} />}
    </form>
  );
}
