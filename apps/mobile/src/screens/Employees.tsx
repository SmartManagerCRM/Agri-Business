import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Trash2, UserCog } from 'lucide-react';
import { ApiError, call } from '../api/client';
import { useGet } from '../api/data';
import { useLang } from '../lib/hooks';
import { fmtDate } from '../lib/format';
import { AddBar, Badge, Button, Card, DangerButton, Empty, ErrorNote, Form, ListItem, Sheet, Spinner, Tabs } from '../ui/kit';

const ROLES = ['general_manager', 'warehouse_manager', 'warehouse_operator', 'procurement_officer', 'sales_manager', 'accountant'];
const MODS = ['products', 'suppliers', 'customers', 'purchase', 'reception', 'stock', 'crates', 'warehouse', 'processing', 'packaging', 'market', 'sales', 'finance', 'reports'];
/** Owner tools: employees (roles, custom permissions, suspension, password reset) and authorised devices. Online-only by design. */
export function Employees() {
  const { t } = useTranslation(); const lang = useLang(); const [tab, setTab] = useState<'people' | 'devices'>('people'); const people = useGet<any[]>('/v1/employees'); const devs = useGet<any[]>(tab === 'devices' ? '/v1/devices' : null);
  const [sheet, setSheet] = useState<'new' | null>(null); const [sel, setSel] = useState<any | null>(null); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState<string | null>(null);
  const fail = (e: unknown) => setErr(t(`errors.${e instanceof ApiError ? e.code : 'server_error'}`, { defaultValue: t('errors.server_error') }));
  async function create(v: Record<string, string>) { setErr(null); try { await call('/v1/employees', { method: 'POST', body: JSON.stringify({ username: v.username, password: v.password, fullName: v.fullName, role: v.role }) }); await people.reload(); setSheet(null); } catch (e) { fail(e); } }
  async function patch(id: string, body: object) { setErr(null); try { await call(`/v1/employees/${id}`, { method: 'PATCH', body: JSON.stringify(body) }); await people.reload(); setSel(null); } catch (e) { fail(e); } }
  async function post(path: string, body: object = {}) { setErr(null); setOk(null); try { await call(path, { method: 'POST', body: JSON.stringify(body) }); await Promise.all([people.reload(), devs.reload()]); setOk(t('common.saved')); setSel(null); } catch (e) { fail(e); } }
  return (
    <div className="space-y-3"><Tabs tabs={[{ id: 'people', label: t('emp.people') }, { id: 'devices', label: t('employees.devices') }]} value={tab} onChange={setTab} />{err && <ErrorNote>{err}</ErrorNote>}{ok && <p role="status" className="rounded-xl bg-mint px-4 py-3 text-sm text-forest">{ok}</p>}
      {tab === 'people' ? <>
        <AddBar onClick={() => { setErr(null); setSheet('new'); }}>{t('emp.add')}</AddBar>
        {!people.data ? <Spinner /> : <ul className="space-y-2.5">{people.data.map((p) => <li key={p.id}><ListItem icon={UserCog} tone={p.suspended ? 'rose' : 'green'} onClick={() => { setErr(null); setSel(p); }} title={p.full_name || p.username} subtitle={`${p.username} · ${t(`role.${p.role}`)}`} badges={<>{p.suspended && <Badge tone="bad">{t('emp.suspended')}</Badge>}{p.permissions.length > 0 && <Badge tone="info">{t('emp.custom')}</Badge>}</>} /></li>)}</ul>}
      </> : !devs.data ? <Spinner /> : devs.data.length === 0 ? <Empty>{t('common.none')}</Empty> : devs.data.map((d) => <Card key={d.id} className="flex items-center justify-between gap-3"><div><div className="font-semibold">{d.name || d.id.slice(0, 8)}</div><div className="text-xs text-muted">{t('emp.lastSeen')}: {d.last_seen_at ? fmtDate(d.last_seen_at, lang) : '—'}</div></div>{d.revoked ? <Badge tone="bad">{t('employees.revoked')}</Badge> : <Button variant="danger" onClick={() => post(`/v1/devices/${d.id}/revoke`)}>{t('employees.revoke')}</Button>}</Card>)}
      {sheet === 'new' && <Sheet title={t('emp.add')} onClose={() => setSheet(null)}><Form fields={[{ name: 'fullName', label: t('activate.fullName') }, { name: 'username', label: t('login.username'), req: true }, { name: 'password', label: t('login.password'), type: 'password', req: true, hint: t('activate.passwordHint') }, { name: 'role', label: t('emp.role'), type: 'select', options: ROLES.map((r) => ({ value: r, label: t(`role.${r}`) })) }]} submit={t('common.save')} onSubmit={create} extra={err ? <ErrorNote>{err}</ErrorNote> : null} /></Sheet>}
      {sel && <Sheet title={sel.full_name || sel.username} onClose={() => setSel(null)}><div className="space-y-3">{err && <ErrorNote>{err}</ErrorNote>}
        <Form fields={[{ name: 'role', label: t('emp.role'), type: 'select', options: ROLES.map((r) => ({ value: r, label: t(`role.${r}`) })) }]} initial={{ role: sel.role }} submit={t('emp.saveRole')} onSubmit={(v) => patch(sel.id, { role: v.role })} />
        <Card className="space-y-1"><h3 className="text-sm font-semibold">{t('emp.extraPerms')}</h3><p className="text-xs text-muted">{t('emp.extraHint')}</p><div className="grid grid-cols-2 gap-1">{MODS.map((m) => { const on = sel.permissions.includes(`${m}.*`); return <label key={m} className="flex min-h-10 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-[#267A50]" checked={on} onChange={() => setSel({ ...sel, permissions: on ? sel.permissions.filter((x: string) => x !== `${m}.*`) : [...sel.permissions, `${m}.*`] })} />{t(`emp.mod_${m}`)}</label>; })}</div><Button variant="ghost" className="w-full" onClick={() => patch(sel.id, { permissions: sel.permissions })}>{t('emp.savePerms')}</Button></Card>
        <div className="grid grid-cols-2 gap-2"><Button variant={sel.suspended ? 'ghost' : 'danger'} onClick={() => post(`/v1/employees/${sel.id}/suspend`, { suspended: !sel.suspended })}>{sel.suspended ? t('emp.reactivate') : t('emp.suspend')}</Button></div>
        <Form fields={[{ name: 'password', label: t('emp.newPassword'), type: 'password', req: true, hint: t('activate.passwordHint') }]} submit={t('emp.resetPassword')} onSubmit={(v) => post(`/v1/employees/${sel.id}/reset-password`, { password: v.password })} />
        <DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={async () => { setErr(null); try { await call(`/v1/employees/${sel.id}`, { method: 'DELETE' }); await people.reload(); setSel(null); } catch (e) { fail(e); } }}>{t('common.remove')}</DangerButton></div></Sheet>}
    </div>
  );
}
