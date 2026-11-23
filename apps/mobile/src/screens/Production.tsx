import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cog, PackageCheck, Plus, Trash2, Undo2 } from 'lucide-react';
import { useGet } from '../api/data';
import { useLang, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { dateToMs, kgToG, moneyToM, today } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Field, IconButton, OutcomeBanner, Select, Spinner, Tabs, TextArea, Avatar } from '../ui/kit';

/** Processing & sorting: pick what goes in, say what comes out (by grade) and what was lost. Mass must balance exactly. */
export function Processing() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const [tab, setTab] = useState<'new' | 'history'>('new');
  const prods = useOptions('/v1/products', (p) => p.name); const grades = useOptions('/v1/grades', (g) => g.name, (g) => g.name); const locs = useOptions('/v1/locations', (l) => l.label);
  const hist = useGet<any[]>('/v1/processing'); const [pid, setPid] = useState(''); const product = pid || prods.options[0]?.value || '';
  const inv = useGet<any[]>(product ? `/v1/inventory?productId=${product}` : null, [product]); const bulk = (inv.data ?? []).filter((r) => r.pack_format === 'bulk');
  const [use, setUse] = useState<Record<string, string>>({}); const [outs, setOuts] = useState([{ grade: 'A', qty: '', loc: '' }]); const [f, setF] = useState({ loss: '', damaged: '', expense: '', employees: '', notes: '', date: today() }); const [err, setErr] = useState<string | null>(null);
  const kgf = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  const totalIn = Object.entries(use).reduce((s, [, q]) => s + (kgToG(q) || 0), 0), totalOut = outs.reduce((s, o) => s + (kgToG(o.qty) || 0), 0) + (kgToG(f.loss || '0') || 0) + (kgToG(f.damaged || '0') || 0);
  const diff = totalIn - totalOut;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (totalIn <= 0) return setErr(t('proc.pickInputs')); if (diff !== 0) return setErr(t('f.unbalanced', { kg: fmtKg(diff, lang) })); if (outs.some((o) => !(kgToG(o.qty) > 0) || !o.loc)) return setErr(t('proc.fillOutputs'));
    const o = await op.run('processing.run', { productId: product, performedAt: dateToMs(f.date), inputs: Object.entries(use).filter(([, q]) => kgToG(q) > 0).map(([k, q]) => { const r = bulk.find((x) => x.bucket_key === k)!; return { grade: r.grade, lotId: r.lot_id, locationId: r.location_id, qtyG: kgToG(q) }; }),
      outputs: outs.map((x) => ({ grade: x.grade, qtyG: kgToG(x.qty), locationId: x.loc })), lossG: kgToG(f.loss || '0'), damagedG: kgToG(f.damaged || '0'), expenseMillimes: moneyToM(f.expense || '0') || 0, employees: f.employees || undefined, notes: f.notes || undefined });
    if (o.state === 'confirmed') { setUse({}); setOuts([{ grade: 'A', qty: '', loc: '' }]); setF({ ...f, loss: '', damaged: '', expense: '', notes: '' }); await Promise.all([inv.reload(), hist.reload()]); }
  }
  return (
    <div className="space-y-3">
      <Tabs tabs={[{ id: 'new', label: t('proc.new') }, { id: 'history', label: t('proc.history') }]} value={tab} onChange={setTab} />
      {tab === 'history' ? (hist.loading && !hist.data ? <Spinner /> : (hist.data ?? []).length === 0 ? <Empty icon={Cog}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{op.outcome?.state === 'failed' && <li><OutcomeBanner o={op.outcome} /></li>}{(hist.data ?? []).map((h) => <li key={h.id}><Card className="flex items-start gap-3 !p-3.5"><Avatar icon={Cog} /><div className="min-w-0 flex-1 space-y-0.5"><div className="flex justify-between gap-2"><span className="truncate font-semibold">{h.op_no} · {h.product_name}</span><span className="shrink-0 text-xs text-muted">{fmtDate(h.performed_at, lang)}</span></div>
        <div className="text-sm text-muted">{t('proc.input')}: {kgf(h.input_g)} → {h.outputs.map((o: any) => `${o.grade} ${fmtKg(o.qty_g, lang)}`).join(' · ')} · {t('proc.loss')} {fmtKg(h.loss_g + h.damaged_g, lang)}</div><div className="text-xs text-muted">{t('proc.expense')}: {fmtMoney(h.expense_millimes, lang)}{h.employees ? ` · ${h.employees}` : ''}</div></div>
        <IconButton icon={Undo2} tone="danger" label={t('common.undo')} onClick={async () => { if (!window.confirm(t('common.confirmUndo'))) return; const o = await op.run('processing.void', { opId: h.id }); if (o.state === 'confirmed') await Promise.all([hist.reload(), inv.reload()]); }} /></Card></li>)}</ul>) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Select label={t('f.product')} value={product} onChange={(e) => { setPid(e.target.value); setUse({}); }} options={prods.options} />
          <Card className="space-y-2"><h3 className="text-sm font-semibold">{t('proc.inputs')}</h3>
            {inv.loading && !inv.data ? <Spinner /> : bulk.length === 0 ? <Empty>{t('proc.noBulk')}</Empty> : bulk.map((r) => <div key={r.bucket_key} className="flex items-center gap-2"><div className="min-w-0 flex-1 text-sm"><div className="truncate font-medium">{r.lot_number} · {t('f.grade')} {r.grade}</div><div className="truncate text-xs text-muted">{r.location_label} · {kgf(r.qty_g)}{r.crate_code ? ` · ${r.crate_code}` : ''}</div></div>
              <input aria-label={`${r.lot_number} kg`} inputMode="decimal" placeholder="kg" value={use[r.bucket_key] ?? ''} onChange={(e) => setUse({ ...use, [r.bucket_key]: e.target.value })} className="min-h-11 w-24 rounded-2xl border border-line bg-white px-3 text-end" />
              <button type="button" className="text-xs font-semibold text-leaf" onClick={() => setUse({ ...use, [r.bucket_key]: String(r.qty_g / 1000) })}>{t('proc.all')}</button></div>)}
            <div className="text-end text-sm font-semibold">{t('proc.totalIn')}: {kgf(totalIn)}</div></Card>
          <Card className="space-y-3"><h3 className="text-sm font-semibold">{t('proc.outputs')}</h3>
            {outs.map((o, i) => <div key={i} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2"><Select label={t('f.grade')} value={o.grade} onChange={(e) => setOuts(outs.map((x, k) => (k === i ? { ...x, grade: e.target.value } : x)))} options={grades.options.length ? grades.options : [{ value: 'A', label: 'A' }]} /><Field label={t('f.qtyKg')} inputMode="decimal" value={o.qty} onChange={(e) => setOuts(outs.map((x, k) => (k === i ? { ...x, qty: e.target.value } : x)))} />
              <button type="button" aria-label={t('common.delete')} className="grid size-12 place-items-center text-danger" onClick={() => setOuts(outs.filter((_, k) => k !== i))} disabled={outs.length === 1}><Trash2 size={18} aria-hidden /></button>
              <div className="col-span-3"><Select label={t('f.location')} value={o.loc} onChange={(e) => setOuts(outs.map((x, k) => (k === i ? { ...x, loc: e.target.value } : x)))} options={[{ value: '', label: '—' }, ...locs.options]} /></div></div>)}
            <Button type="button" variant="ghost" className="flex w-full items-center justify-center gap-1.5" onClick={() => setOuts([...outs, { grade: 'B', qty: '', loc: outs[outs.length - 1].loc }])}><Plus size={16} aria-hidden />{t('proc.addOutput')}</Button></Card>
          <div className="grid grid-cols-2 gap-3"><Field label={t('proc.lossKg')} inputMode="decimal" value={f.loss} onChange={(e) => setF({ ...f, loss: e.target.value })} /><Field label={t('proc.damagedKg')} inputMode="decimal" value={f.damaged} onChange={(e) => setF({ ...f, damaged: e.target.value })} /></div>
          <p role="status" className={`text-sm font-medium ${diff === 0 && totalIn > 0 ? 'text-leaf' : 'text-danger'}`}>{diff === 0 && totalIn > 0 ? t('f.balanced') : t('f.unbalanced', { kg: fmtKg(diff, lang) })}</p>
          <div className="grid grid-cols-2 gap-3"><Field label={t('proc.expenseAmt')} inputMode="decimal" value={f.expense} onChange={(e) => setF({ ...f, expense: e.target.value })} hint={t('proc.expenseHint')} /><Field label={t('f.date')} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <Field label={t('proc.employees')} value={f.employees} onChange={(e) => setF({ ...f, employees: e.target.value })} /><TextArea label={t('f.notes')} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          {err && <ErrorNote>{err}</ErrorNote>}<OutcomeBanner o={op.outcome} />{op.outcome?.state === 'confirmed' && <Card className="space-y-1 text-sm"><b>{op.outcome.result.opNo}</b>{op.outcome.result.outputs.map((o: any) => <div key={o.grade} className="flex justify-between"><span>{t('f.grade')} {o.grade}: {kgf(o.qtyG)}</span><span className="tabular-nums">{fmtMoney(o.costPerKgMillimes, lang)}/{t('common.kg')}</span></div>)}</Card>}
          <Button type="submit" className="w-full" disabled={op.busy}>{op.busy ? t('common.loading') : t('proc.run')}</Button>
        </form>)}
    </div>
  );
}

/** Packaging: bulk graded stock → counted cartons/bags in a SEPARATE finished-goods balance, with full per-carton cost. */
export function Packaging() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const [tab, setTab] = useState<'new' | 'history'>('new');
  const prods = useOptions('/v1/products', (p) => p.name); const fmts = useOptions('/v1/pack-formats', (f) => f.name); const mats = useOptions('/v1/packaging-materials', (m) => m.name); const locs = useOptions('/v1/locations', (l) => l.label);
  const hist = useGet<any[]>('/v1/packaging'); const [pid, setPid] = useState(''); const product = pid || prods.options[0]?.value || '';
  const inv = useGet<any[]>(product ? `/v1/inventory?productId=${product}` : null, [product]); const bulk = (inv.data ?? []).filter((r) => r.pack_format === 'bulk');
  const gradesAvail = useMemo(() => [...new Set(bulk.map((r) => r.grade))], [bulk]);
  const [f, setF] = useState({ grade: '', format: '', packs: '', mat: '', matCost: '', labor: '', proc: '', loc: '', date: today() }); const [err, setErr] = useState<string | null>(null);
  const grade = f.grade || gradesAvail[0] || ''; const format = fmts.rows.find((x) => x.id === (f.format || fmts.options[0]?.value));
  const netG = format && f.packs ? Math.round(Number(f.packs) || 0) * format.net_g : 0; const pool = bulk.filter((r) => r.grade === grade); const poolG = pool.reduce((s, r) => s + r.qty_g, 0), poolCost = pool.reduce((s, r) => s + r.cost_millimes, 0);
  const material = f.matCost ? moneyToM(f.matCost) || 0 : f.mat ? Math.round((Number(f.packs) || 0) * (mats.rows.find((m) => m.id === f.mat)?.unit_cost_millimes ?? 0)) : 0;
  const extra = material + (moneyToM(f.labor || '0') || 0) + (moneyToM(f.proc || '0') || 0); const estIn = poolG ? Math.round((poolCost * netG) / poolG) : 0; const estTotal = estIn + extra;
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); const packs = Math.round(Number(f.packs) || 0);
    if (!format || packs <= 0 || !grade) return setErr(t('pack.fill')); if (netG > poolG) return setErr(t('errors.insufficient_stock'));
    const o = await op.run('packaging.run', { productId: product, grade, formatId: format.id, packs, materialId: f.mat || undefined, materialCostMillimes: f.matCost ? moneyToM(f.matCost) : undefined, laborMillimes: moneyToM(f.labor || '0') || 0, processingMillimes: moneyToM(f.proc || '0') || 0, outputLocationId: f.loc || undefined, performedAt: dateToMs(f.date) });
    if (o.state === 'confirmed') { setF({ ...f, packs: '', matCost: '', labor: '', proc: '' }); await Promise.all([inv.reload(), hist.reload()]); }
  }
  return (
    <div className="space-y-3">
      <Tabs tabs={[{ id: 'new', label: t('pack.new') }, { id: 'history', label: t('proc.history') }]} value={tab} onChange={setTab} />
      {tab === 'history' ? (hist.loading && !hist.data ? <Spinner /> : (hist.data ?? []).length === 0 ? <Empty icon={PackageCheck}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{op.outcome?.state === 'failed' && <li><OutcomeBanner o={op.outcome} /></li>}{(hist.data ?? []).map((h) => <li key={h.id}><Card className="flex items-start gap-3 !p-3.5"><Avatar icon={PackageCheck} tone="gold" /><div className="min-w-0 flex-1 space-y-0.5"><div className="flex justify-between gap-2"><span className="truncate font-semibold">{h.op_no} · {h.product_name}</span><span className="shrink-0 text-xs text-muted">{fmtDate(h.performed_at, lang)}</span></div>
        <div className="text-sm">{h.packs} × {h.format_name} · {t('f.grade')} {h.grade} <Badge tone="info">{fmtKg(h.net_g, lang)} {t('common.kg')}</Badge></div><div className="flex justify-between text-xs text-muted"><span>{t('pack.costPerPack')}: <b className="text-forest">{fmtMoney(h.cost_per_pack_millimes, lang)}</b></span><span>{t('pack.costPerKg')}: {fmtMoney(h.cost_per_kg_millimes, lang)}</span></div></div>
        <IconButton icon={Undo2} tone="danger" label={t('common.undo')} onClick={async () => { if (!window.confirm(t('common.confirmUndo'))) return; const o = await op.run('packaging.void', { opId: h.id }); if (o.state === 'confirmed') await Promise.all([hist.reload(), inv.reload()]); }} /></Card></li>)}</ul>) : (
        <form onSubmit={submit} className="space-y-3" noValidate>
          <Select label={t('f.product')} value={product} onChange={(e) => { setPid(e.target.value); setF({ ...f, grade: '' }); }} options={prods.options} />
          {inv.loading && !inv.data ? <Spinner /> : gradesAvail.length === 0 ? <Empty>{t('proc.noBulk')}</Empty> : <>
            <div className="grid grid-cols-2 gap-3"><Select label={t('f.grade')} value={grade} onChange={(e) => setF({ ...f, grade: e.target.value })} options={gradesAvail.map((g) => ({ value: g, label: g }))} /><Select label={t('pack.format')} value={format?.id ?? ''} onChange={(e) => setF({ ...f, format: e.target.value })} options={fmts.options} /></div>
            <p className="text-xs text-muted">{t('pack.available')}: {fmtKg(poolG, lang)} {t('common.kg')}</p>
            <Field label={t('pack.packs')} inputMode="numeric" value={f.packs} onChange={(e) => setF({ ...f, packs: e.target.value })} hint={netG ? `= ${fmtKg(netG, lang)} ${t('common.kg')}` : undefined} />
            <div className="grid grid-cols-2 gap-3"><Select label={t('pack.material')} value={f.mat} onChange={(e) => setF({ ...f, mat: e.target.value })} options={[{ value: '', label: '—' }, ...mats.options]} /><Field label={t('pack.materialCost')} inputMode="decimal" value={f.matCost} onChange={(e) => setF({ ...f, matCost: e.target.value })} hint={t('pack.materialHint')} /></div>
            <div className="grid grid-cols-2 gap-3"><Field label={t('pack.labor')} inputMode="decimal" value={f.labor} onChange={(e) => setF({ ...f, labor: e.target.value })} /><Field label={t('pack.processing')} inputMode="decimal" value={f.proc} onChange={(e) => setF({ ...f, proc: e.target.value })} /></div>
            <div className="grid grid-cols-2 gap-3"><Select label={t('pack.outLocation')} value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })} options={[{ value: '', label: t('pack.sameLocation') }, ...locs.options]} /><Field label={t('f.date')} type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
            {netG > 0 && poolG > 0 && <Card className="space-y-1 text-sm"><div className="flex justify-between"><span className="text-muted">{t('pack.estTotal')} <Badge tone="warn">{t('common.est')}</Badge></span><b className="tabular-nums">{fmtMoney(estTotal, lang)}</b></div><div className="flex justify-between"><span className="text-muted">{t('pack.costPerPack')}</span><b className="tabular-nums">{fmtMoney(Math.round(estTotal / Math.max(1, Number(f.packs))), lang)}</b></div></Card>}
            {err && <ErrorNote>{err}</ErrorNote>}<OutcomeBanner o={op.outcome} />
            {op.outcome?.state === 'confirmed' && <Card className="space-y-1 text-sm"><b>{op.outcome.result.opNo}</b><div className="flex justify-between"><span>{t('pack.totalCost')}</span><span className="tabular-nums">{fmtMoney(op.outcome.result.totalCostMillimes, lang)}</span></div><div className="flex justify-between"><span>{t('pack.costPerPack')}</span><b className="tabular-nums">{fmtMoney(op.outcome.result.costPerPackMillimes, lang)}</b></div><div className="flex justify-between"><span>{t('pack.costPerKg')}</span><span className="tabular-nums">{fmtMoney(op.outcome.result.costPerKgMillimes, lang)}</span></div></Card>}
            <Button type="submit" className="w-full" disabled={op.busy}>{op.busy ? t('common.loading') : t('pack.run')}</Button></>}
        </form>)}
    </div>
  );
}
