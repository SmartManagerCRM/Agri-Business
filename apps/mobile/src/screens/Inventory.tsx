import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useLang, useNav, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtMoney } from '../lib/format';
import { DAY, kgToG, moneyToM } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Form, OutcomeBanner, Sheet, Spinner, Tabs, Select } from '../ui/kit';

export function Inventory() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp();
  const nav = useNav(); const [tab, setTab] = useState<'stock' | 'ledger'>(nav.arg === 'ledger' ? 'ledger' : 'stock'); const [pid, setPid] = useState('');
  const prods = useOptions('/v1/products', (p) => p.name); const locs = useOptions('/v1/locations', (l) => l.label);
  const stock = useGet<any[]>(`/v1/inventory${pid ? `?productId=${pid}` : ''}`, [pid]); const ledger = useGet<any[]>(tab === 'ledger' ? '/v1/ledger?limit=100' : null);
  const [row, setRow] = useState<any | null>(null); const [act, setAct] = useState<'transfer' | 'loss' | 'adjust' | 'revalue' | null>(null); const [check, setCheck] = useState<any | null>(null);
  const now = Date.now(); const rows = stock.data ?? [];
  async function run(kind: string, payload: Record<string, unknown>) { const o = await op.run(kind, payload); if (o.state === 'confirmed') { await stock.reload(); setAct(null); setRow(null); } }
  const verify = async () => setCheck(await call('/v1/inventory/reconcile'));
  const total = rows.reduce((s, r) => s + r.qty_g, 0), cost = rows.reduce((s, r) => s + r.cost_millimes, 0);
  return (
    <div className="space-y-3">
      <Tabs tabs={[{ id: 'stock', label: t('inventory.title') }, { id: 'ledger', label: t('inventory.ledger') }]} value={tab} onChange={setTab} />
      {tab === 'stock' ? <>
        <Select label={t('f.product')} value={pid} onChange={(e) => setPid(e.target.value)} options={[{ value: '', label: t('f.allProducts') }, ...prods.options]} />
        <div className="grid grid-cols-2 gap-2"><Card className="!p-3"><div className="text-xs text-muted">{t('dashboard.stored')}</div><div className="font-semibold tabular-nums text-forest">{fmtKg(total, lang)} {t('common.kg')}</div></Card><Card className="!p-3"><div className="text-xs text-muted">{t('inventory.cost')}</div><div className="font-semibold tabular-nums text-forest">{fmtMoney(cost, lang)}</div></Card></div>
        <Button variant="ghost" className="flex w-full items-center justify-center gap-2" onClick={verify}>{check?.ok === false ? <ShieldAlert size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}{t('inventory.reconcile')}{check && `: ${check.ok ? t('dashboard.ok') : t('dashboard.bad')}`}</Button>
        {stock.error && !stock.data && <ErrorNote>{t(`errors.${stock.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
        {stock.loading && !stock.data ? <Spinner /> : rows.length === 0 ? <Empty>{t('dashboard.empty')}</Empty> : <ul className="space-y-2">{rows.map((r) => { const age = Math.floor((now - r.received_at) / DAY); const dl = r.deadline ? Math.ceil((r.deadline - now) / DAY) : null; return (
          <li key={r.bucket_key}><button className="w-full text-start" onClick={() => { op.reset(); setAct(null); setRow(r); }}><Card className="space-y-1">
            <div className="flex items-center justify-between gap-2"><span className="truncate font-semibold">{r.product_name}</span><span className="font-semibold tabular-nums text-forest">{fmtKg(r.qty_g, lang)} {t('common.kg')}</span></div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted"><span>{r.lot_number}</span><span>· {t('inventory.grade')} {r.grade}</span>{r.pack_format !== 'bulk' && <Badge tone="info">{parseInt(r.pack_format) / 1000} {t('common.kg')} ×</Badge>}{r.crate_code && <Badge>{r.crate_code}</Badge>}</div>
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs text-muted"><span>{r.location_label ?? r.location_id}</span><span>{fmtMoney(Math.round((r.cost_millimes * 1000) / r.qty_g), lang)}/{t('common.kg')} · {t('f.ageDays', { n: age })}</span></div>
            {dl !== null && dl <= 7 && <Badge tone={dl < 0 ? 'bad' : 'warn'}>{dl < 0 ? t('f.pastDeadline') : t('f.deadlineIn', { n: dl })}</Badge>}
          </Card></button></li>); })}</ul>}
      </> : (ledger.loading && !ledger.data ? <Spinner /> : <><p className="text-xs text-muted">{t('inventory.ledgerNote')}</p><ul className="space-y-1.5">{(ledger.data ?? []).map((l) => <li key={l.id}><Card className="!p-3 flex items-center justify-between gap-2 text-sm"><div className="min-w-0"><div className="font-medium">{t(`ledger.${l.type}`, { defaultValue: l.type })} · {l.lot_number}</div><div className="truncate text-xs text-muted">{fmtDate(l.at, lang)}</div></div><div className={`text-end tabular-nums ${l.delta_qty_g < 0 ? 'text-danger' : 'text-forest'}`}><div>{l.delta_qty_g > 0 ? '+' : ''}{fmtKg(l.delta_qty_g, lang)} {t('common.kg')}</div><div className="text-xs text-muted">{fmtMoney(l.delta_cost_millimes, lang)}</div></div></Card></li>)}</ul></>)}
      {row && <Sheet title={`${row.product_name} · ${row.lot_number}`} onClose={() => setRow(null)}>
        <div className="space-y-3">
          <p className="text-sm text-muted">{fmtKg(row.qty_g, lang)} {t('common.kg')} · {row.location_label}{row.crate_code ? ` · ${row.crate_code}` : ''}</p>
          <div className="grid grid-cols-3 gap-2"><Button variant="ghost" disabled={!!row.crate_id} onClick={() => setAct('transfer')}>{t('inventory.transfer')}</Button><Button variant="ghost" onClick={() => setAct('loss')}>{t('inventory.lossDamage')}</Button><Button variant="ghost" disabled={!!row.crate_id} onClick={() => setAct('adjust')}>{t('inventory.adjust')}</Button></div>
          <Button variant="outline" className="w-full" onClick={() => setAct('revalue')}>{t('inventory.revalue')}</Button>
          {act === 'revalue' && <Form fields={[{ name: 'value', label: t('inventory.newValue'), type: 'number', req: true, hint: t('inventory.revalueHint') }, { name: 'reason', label: t('f.reason'), req: true }]} initial={{ value: String(row.cost_millimes / 1000) }} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />}
            onSubmit={(v) => run('stock.revalue', { bucketKey: row.bucket_key, newCostMillimes: moneyToM(v.value), reason: v.reason })} />}
          {row.crate_id && <p className="text-xs text-muted">{t('inventory.useCrateOps')}</p>}
          {act === 'transfer' && <Form fields={[{ name: 'to', label: t('f.toLocation'), type: 'select', options: locs.options.filter((o) => o.value !== row.location_id), req: true }, { name: 'qty', label: t('f.qtyKg'), type: 'number', req: true }]} initial={{ qty: String(row.qty_g / 1000) }} submit={t('inventory.transfer')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />}
            onSubmit={(v) => run('stock.transfer', { productId: row.product_id, lotId: row.lot_id, grade: row.grade, packFormat: row.pack_format, fromLocationId: row.location_id, toLocationId: v.to, qtyG: kgToG(v.qty) })} />}
          {act === 'loss' && <Form fields={[{ name: 'type', label: t('f.type'), type: 'select', options: [{ value: 'LOSS', label: t('ledger.LOSS') }, { value: 'DAMAGE', label: t('ledger.DAMAGE') }] }, { name: 'qty', label: t('f.qtyKg'), type: 'number', req: true }]} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />}
            onSubmit={(v) => run('stock.withdraw', { productId: row.product_id, lotId: row.lot_id, grade: row.grade, locationId: row.location_id, packFormat: row.pack_format, type: v.type, qtyG: kgToG(v.qty) })} />}
          {act === 'adjust' && <Form fields={[{ name: 'mode', label: t('f.type'), type: 'select', options: [{ value: 'count', label: t('inventory.physicalCount') }, { value: 'delta', label: t('inventory.change') }] }, { name: 'qty', label: t('f.qtyKg'), type: 'number', req: true, hint: t('inventory.adjustHint') }, { name: 'reason', label: t('f.reason'), req: true }]} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />}
            onSubmit={(v) => v.mode === 'count' ? run('stock.count', { bucketKey: row.bucket_key, countedG: kgToG(v.qty), reason: v.reason }) : run('stock.adjust', { bucketKey: row.bucket_key, deltaG: kgToG(v.qty), reason: v.reason })} />}
        </div>
      </Sheet>}
    </div>
  );
}
