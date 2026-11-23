import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { CloudOff, Download, ListChecks, LogOut, RefreshCw, Trash2 } from 'lucide-react';
import { ApiError, apiBase, call, type Session } from '../api/client';
import { useGet } from '../api/data';
import { LANGS } from '../i18n';
import { useLang, useOp } from '../lib/hooks';
import { fmtDate, fmtMoney } from '../lib/format';
import { kgToG, moneyToM } from '../lib/units';
import { discardOp, flushNow, getStore, getSyncState, retryOp, subscribeSync } from '../sync/engine';
import { AddBar, Badge, Button, Card, DangerButton, Empty, ErrorNote, Form, ListItem, OutcomeBanner, Sheet, Tabs } from '../ui/kit';
import { LangSwitch } from '../ui/LangSwitch';

const semverGt = (a: string, b: string) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0); } return false; };

export function SyncPanel() {
  const { t } = useTranslation(); const lang = useLang(); const st = useSyncExternalStore(subscribeSync, getSyncState); const [failed, setFailed] = useState<any[]>([]); const [queue, setQueue] = useState<any[]>([]);
  useEffect(() => { void getStore().then(async (s) => { setFailed(await s.list('failed')); setQueue(await s.list('pending')); }); }, [st.counts.failed, st.counts.pending, st.flushing]);
  return (
    <Card className="space-y-2"><div className="flex items-center justify-between"><h3 className="font-semibold">{t('sync.title')}</h3><Badge tone={st.online ? 'ok' : 'warn'}>{st.online ? t('sync.online') : t('sync.offline')}</Badge></div>
      <div className="grid grid-cols-3 gap-2 text-center text-xs"><div className="rounded-xl bg-mint p-2"><div className="text-lg font-semibold">{st.counts.pending}</div>{t('sync.pending')}</div><div className="rounded-xl bg-mint p-2"><div className="text-lg font-semibold">{st.counts.confirmed}</div>{t('sync.confirmed')}</div><div className={`rounded-xl p-2 ${st.counts.failed ? 'bg-danger/10 text-danger' : 'bg-mint'}`}><div className="text-lg font-semibold">{st.counts.failed}</div>{t('sync.failed')}</div></div>
      <p className="text-xs text-muted">{t('sync.last')}: {st.lastSync ? fmtDate(st.lastSync, lang) + ' ' + new Date(st.lastSync).toLocaleTimeString() : '—'}</p>
      <Button variant="ghost" className="flex w-full items-center justify-center gap-2" disabled={st.flushing} onClick={() => void flushNow(true)}><RefreshCw size={16} className={st.flushing ? 'animate-spin' : ''} aria-hidden />{t('sync.now')}</Button>
      {st.lastError && <p role="alert" className="rounded-xl bg-danger/10 p-3 text-xs text-danger">{t('sync.error')}: {st.lastError}</p>}
      {queue.length > 0 && <div className="space-y-1"><h4 className="text-xs font-semibold uppercase text-muted">{t('sync.queue')}</h4>{queue.map((r) => <div key={r.op.opId} className="flex justify-between gap-2 rounded-lg bg-white px-3 py-2 text-xs"><span className="truncate">{r.op.kind}{r.op.payload?.entity ? ` · ${r.op.payload.entity}` : ''}</span><span className="shrink-0 text-muted">{t('sync.attempts', { n: r.attempts })}</span></div>)}</div>}
      <p className="break-all text-[11px] text-muted">{t('sync.server')}: {apiBase()}</p>
      {failed.map((r) => <div key={r.op.opId} className="space-y-1 rounded-xl bg-danger/10 p-3 text-sm"><div className="font-medium text-danger">{r.op.kind} · {t(`errors.${r.result?.code}`, { defaultValue: r.lastError ?? '' })}</div><p className="text-xs text-muted">{t('sync.failedHint')}</p><div className="flex gap-2"><Button variant="ghost" className="!min-h-9 flex-1 !text-xs" onClick={() => void retryOp(r.op.opId)}>{t('common.retry')}</Button><Button variant="danger" className="!min-h-9 flex-1 !text-xs" onClick={() => void discardOp(r.op.opId)}>{t('common.discard')}</Button></div></div>)}
      {st.counts.pending > 0 && !st.online && <p className="flex items-center gap-1.5 text-xs text-gold-deep"><CloudOff size={14} aria-hidden />{t('sync.waiting')}</p>}</Card>
  );
}

const MASTER = [
  { key: 'grades', entity: 'grades', title: 'set.grades', fields: [{ name: 'name', label: 'f.name', req: true }, { name: 'rank', label: 'set.rank', type: 'number' }], map: (v: any) => ({ name: v.name, rank: v.rank ? Math.round(Number(v.rank)) : 0 }), init: (r: any) => ({ name: r.name, rank: String(r.rank ?? 0) }), show: (r: any) => r.name },
  { key: 'pack-formats', entity: 'pack-formats', title: 'set.formats', fields: [{ name: 'name', label: 'f.name', req: true }, { name: 'kg', label: 'set.netKg', type: 'number', req: true }], map: (v: any) => ({ name: v.name, net_g: kgToG(v.kg) }), init: (r: any) => ({ name: r.name, kg: String(r.net_g / 1000) }), show: (r: any) => `${r.name} · ${r.net_g / 1000} kg` },
  { key: 'crate-types', entity: 'crate-types', title: 'set.crateTypes', fields: [{ name: 'name', label: 'f.name', req: true }, { name: 'kg', label: 'set.capKg', type: 'number', req: true }], map: (v: any) => ({ name: v.name, max_g: kgToG(v.kg) }), init: (r: any) => ({ name: r.name, kg: String(r.max_g / 1000) }), show: (r: any) => `${r.name} · ${r.max_g / 1000} kg` },
  { key: 'packaging-materials', entity: 'packaging-materials', title: 'set.materials', fields: [{ name: 'name', label: 'f.name', req: true }, { name: 'cost', label: 'set.unitCost', type: 'number' }], map: (v: any) => ({ name: v.name, unit_cost_millimes: moneyToM(v.cost || '0') }), init: (r: any) => ({ name: r.name, cost: String((r.unit_cost_millimes ?? 0) / 1000) }), show: (r: any) => `${r.name} · ${fmtMoney(r.unit_cost_millimes, 'en')}` },
] as const;
function MasterData() {
  const { t } = useTranslation(); const [k, setK] = useState<(typeof MASTER)[number]['key']>('grades'); const m = MASTER.find((x) => x.key === k)!; const list = useGet<any[]>(`/v1/${m.key}`, [k]); const op = useOp(); const [sheet, setSheet] = useState<null | { row?: any }>(null);
  async function save(v: Record<string, string>) {
    const data = m.map(v); const o = sheet?.row ? await op.run('crud.update', { entity: m.entity, id: sheet.row.id, data }) : await op.run('crud.create', { entity: m.entity, data: { id: crypto.randomUUID(), ...data } });
    if (o.state === 'confirmed') { await list.reload(); setSheet(null); }
  }
  async function del() { const o = await op.run('crud.delete', { entity: m.entity, id: sheet!.row.id }); if (o.state === 'confirmed') { await list.reload(); setSheet(null); } }
  return (
    <div className="space-y-3"><Tabs tabs={MASTER.map((x) => ({ id: x.key, label: t(x.title) }))} value={k} onChange={setK} /><AddBar onClick={() => { op.reset(); setSheet({}); }}>{t('common.add')}</AddBar>
      {(list.data ?? []).length === 0 ? <Empty icon={ListChecks}>{t('common.none')}</Empty> : <ul className="space-y-2.5">{(list.data ?? []).map((r) => <li key={r.id}><ListItem icon={ListChecks} onClick={() => { op.reset(); setSheet({ row: r }); }} title={m.show(r)} /></li>)}</ul>}
      {sheet && <Sheet title={sheet.row ? t('common.edit') : t(m.title)} onClose={() => setSheet(null)}><Form key={`${k}${sheet.row?.id ?? 'new'}`} fields={m.fields.map((f: any) => ({ ...f, label: t(f.label) }))} initial={sheet.row ? m.init(sheet.row) : {}} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={save} />
        {sheet.row && <div className="mt-3"><DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={del}>{t('common.remove')}</DangerButton></div>}</Sheet>}</div>
  );
}

export function SettingsScreen({ s, onOut, admin }: { s: Session; onOut: () => void; admin: boolean }) {
  const { t } = useTranslation(); const [tab, setTab] = useState<'general' | 'master'>('general'); const biz = useGet<any>('/v1/settings'); const op = useOp(); const [upd, setUpd] = useState<any | null | 'none'>(null); const [updErr, setUpdErr] = useState(false);
  async function check() { setUpdErr(false); try { const r = await fetch(`${apiBase()}/v1/app/version`); const v = await r.json(); setUpd(v.version && semverGt(v.version, __APP_VERSION__) ? v : 'none'); } catch { setUpdErr(true); } }
  async function save(v: Record<string, string>) { try { await call('/v1/settings', { method: 'PATCH', body: JSON.stringify({ name: v.name, default_language: v.lang, base_currency: v.cur, allocation_strategy: v.strategy, alert_days_before: Number(v.alert) }) }); await biz.reload(); op.reset(); } catch (e) { alert(t(`errors.${e instanceof ApiError ? e.code : 'server_error'}`, { defaultValue: t('errors.server_error') })); } }
  return (
    <div className="space-y-3"><Card className="flex items-center justify-between"><div><div className="font-semibold">{biz.data?.name ?? s.businessName ?? s.user.businessId}</div><div className="text-sm text-muted">{s.user.username} · {t(`role.${s.user.role}`, { defaultValue: s.user.role })}</div></div><LangSwitch /></Card>
      <p className="text-xs text-muted">{t('set.businessId')}: <code className="select-all">{s.user.businessId}</code></p>
      <Tabs tabs={[{ id: 'general', label: t('set.general') }, { id: 'master', label: t('set.master') }]} value={tab} onChange={setTab} />
      {tab === 'master' ? <MasterData /> : <>
        {admin && biz.data && <Card className="space-y-2"><h3 className="font-semibold">{t('set.business')}</h3><Form fields={[{ name: 'name', label: t('f.name'), req: true }, { name: 'lang', label: t('set.defaultLang'), type: 'select', options: Object.entries(LANGS).map(([v, l]) => ({ value: v, label: l })), half: true }, { name: 'cur', label: t('set.baseCurrency'), type: 'select', options: ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c })), half: true }, { name: 'strategy', label: t('set.strategy'), type: 'select', options: [{ value: 'FIFO', label: t('set.fifo') }, { value: 'FEFO', label: t('set.fefo') }], hint: t('set.strategyHint') }, { name: 'alert', label: t('set.alertDays'), type: 'number' }]}
          initial={{ name: biz.data.name, lang: biz.data.default_language, cur: biz.data.base_currency, strategy: biz.data.allocation_strategy, alert: String(biz.data.alert_days_before) }} submit={t('common.save')} onSubmit={save} /></Card>}
        <SyncPanel />
        <Card className="space-y-2"><h3 className="font-semibold">{t('set.updates')}</h3><p className="text-sm text-muted">{t('set.version')}: {__APP_VERSION__}</p><Button variant="ghost" className="flex w-full items-center justify-center gap-2" onClick={check}><Download size={16} aria-hidden />{t('set.checkUpdate')}</Button>
          {updErr && <ErrorNote>{t('errors.network')}</ErrorNote>}{upd === 'none' && <p role="status" className="text-sm text-leaf">{t('set.upToDate')}</p>}{upd && upd !== 'none' && <div className="space-y-1 text-sm"><p className="font-semibold text-forest">{t('set.newVersion', { v: upd.version })}</p>{upd.notes && <p className="text-muted">{upd.notes}</p>}<a href={upd.downloadUrl} target="_blank" rel="noreferrer" className="block min-h-12 rounded-xl bg-forest py-3 text-center font-semibold text-white">{t('set.download')}</a><p className="text-xs text-muted">{t('set.installHint')}</p></div>}</Card>
        <Button variant="ghost" onClick={onOut} className="flex w-full items-center justify-center gap-2"><LogOut size={18} aria-hidden />{t('common.logout')}</Button></>}
    </div>
  );
}
