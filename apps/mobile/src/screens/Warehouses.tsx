import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Snowflake, Thermometer, Trash2, Warehouse as WhIcon } from 'lucide-react';
import { useGet } from '../api/data';
import { useLang, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtPct } from '../lib/format';
import { kgToG, num } from '../lib/units';
import { AddBar, Badge, Button, Card, DangerButton, Empty, ErrorNote, Form, ListItem, OutcomeBanner, Sheet, Spinner, Tabs, type FieldDef } from '../ui/kit';

const COLOUR: Record<string, string> = { green: 'bg-fresh/70', amber: 'bg-gold', red: 'bg-danger', unknown: 'bg-black/10' };
const Dot = ({ c }: { c: string }) => <i className={`inline-block size-3 rounded-full ${COLOUR[c] ?? COLOUR.unknown}`} aria-hidden />;

/** Visual map: warehouse → cold room → zone → location, colour-coded by occupancy (green < 70% ≤ amber < 90% ≤ red). */
export function Warehouses() {
  const { t } = useTranslation(); const lang = useLang(); const [tab, setTab] = useState<'map' | 'manage'>('map'); const map = useGet<any[]>('/v1/warehouse/map');
  const [loc, setLoc] = useState<any | null>(null); const kgf = (g: number) => `${fmtKg(g, lang)} ${t('common.kg')}`;
  return (
    <div className="space-y-3">
      <Tabs tabs={[{ id: 'map', label: t('wh.map') }, { id: 'manage', label: t('wh.manage') }]} value={tab} onChange={setTab} />
      {tab === 'manage' ? <Manage onChanged={map.reload} /> : map.loading && !map.data ? <Spinner /> : map.error && !map.data ? <ErrorNote>{t(`errors.${map.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote> : (map.data ?? []).length === 0 ? <Empty>{t('wh.noneYet')}</Empty> : (
        <>
          <div className="flex gap-3 text-xs text-muted"><span><Dot c="green" /> &lt;70%</span><span><Dot c="amber" /> 70–90%</span><span><Dot c="red" /> ≥90%</span><span><Dot c="unknown" /> {t('wh.noCapacity')}</span></div>
          {(map.data ?? []).map((w: any) => (
            <div key={w.id} className="space-y-2"><h2 className="text-sm font-semibold uppercase tracking-wide text-forest">{w.name}</h2>
              {w.cold_rooms.map((r: any) => (
                <Card key={r.id} className="space-y-3">
                  <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-2 font-semibold"><Snowflake size={16} className="text-leaf" aria-hidden />{r.name}</span><span className="flex items-center gap-2 text-xs"><Dot c={r.colour} />{fmtPct(r.occupancy_pct, lang)}</span></div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted"><span>{kgf(r.stored_g)} / {kgf(r.capacity_g)}</span><span>· {t('wh.available')} {kgf(r.available_g)}</span>
                    {r.temp !== null && <Badge tone={r.alarm ? 'bad' : 'ok'}>{r.temp}°C{r.humidity !== null ? ` · ${r.humidity}%` : ''}</Badge>}{r.status !== 'operational' && <Badge tone="warn">{t(`wh.st_${r.status}`)}</Badge>}</div>
                  {r.zones.map((z: any) => <div key={z.zone}><div className="mb-1 flex items-center justify-between text-xs font-medium"><span>{t('wh.zone')} {z.zone}</span><span className="text-muted">{fmtPct(z.occupancy_pct, lang)}</span></div>
                    <div className="grid grid-cols-4 gap-1.5">{z.locations.map((l: any) => <button key={l.id} onClick={() => setLoc(l)} aria-label={`${l.label} ${fmtPct(l.occupancy_pct, lang)}`} className={`min-h-12 rounded-lg p-1 text-[10px] font-semibold leading-tight text-white ${COLOUR[l.colour]} ${l.colour === 'unknown' ? '!text-ink' : ''}`}>{l.rack ?? l.label.split('/').pop()}{l.shelf ? `-${l.shelf}` : ''}<br />{l.stored_g ? `${fmtKg(l.stored_g, lang)}` : ''}</button>)}</div></div>)}
                  {r.zones.length === 0 && <Empty>{t('wh.noLocations')}</Empty>}
                </Card>))}
              {w.other_locations.map((z: any) => z.locations.map((l: any) => <button key={l.id} onClick={() => setLoc(l)} className="w-full text-start"><Card className="flex items-center justify-between"><span className="flex items-center gap-2 text-sm"><Dot c={l.colour} />{l.label}</span><span className="text-xs text-muted">{kgf(l.stored_g)}</span></Card></button>))}
            </div>))}
        </>)}
      {loc && <Sheet title={loc.label} onClose={() => setLoc(null)}><div className="space-y-2 text-sm">
        <div className="flex justify-between"><span className="text-muted">{t('wh.stored')}</span><b>{kgf(loc.stored_g)}</b></div><div className="flex justify-between"><span className="text-muted">{t('wh.capacity')}</span><b>{loc.capacity_g ? kgf(loc.capacity_g) : '—'}</b></div><div className="flex justify-between"><span className="text-muted">{t('wh.occupancy')}</span><b>{fmtPct(loc.occupancy_pct, lang)}</b></div>
        <h3 className="pt-2 font-semibold">{t('nav.products')}</h3>{loc.products.length ? <div className="flex flex-wrap gap-2">{loc.products.map((p: string) => <Badge key={p}>{p}</Badge>)}</div> : <Empty>{t('common.none')}</Empty>}
        <h3 className="pt-2 font-semibold">{t('nav.crates')}</h3>{loc.crates.length ? <ul className="space-y-1">{loc.crates.map((c: any) => <li key={c.id} className="flex justify-between"><span>{c.code}{c.product_name ? ` · ${c.product_name}` : ''}</span><span className="tabular-nums text-muted">{kgf(c.net_g)}</span></li>)}</ul> : <Empty>{t('common.none')}</Empty>}
      </div></Sheet>}
    </div>
  );
}

function Manage({ onChanged }: { onChanged: () => void }) {
  const { t } = useTranslation(); const op = useOp(); const whs = useOptions('/v1/warehouses', (w) => w.name); const rooms = useOptions('/v1/cold-rooms', (r) => r.name); const locs = useGet<any[]>('/v1/locations');
  const [sheet, setSheet] = useState<null | { kind: 'wh' | 'room' | 'loc'; row?: any }>(null);
  const prime = async (o: { state: string }) => { if (o.state === 'confirmed') { await Promise.all([whs.reload(), rooms.reload(), locs.reload()]); onChanged(); setSheet(null); } };
  const F = (name: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ name, label, ...extra });
  const n = (x: string) => (x === '' ? undefined : num(x)); const nn = (x: string) => (x === '' ? null : num(x)); const str = (r: any, k: string) => (r?.[k] == null ? '' : String(r[k]));
  const save = async (v: Record<string, string>) => {
    const row = sheet!.row; const upd = !!row; const entity = sheet!.kind === 'wh' ? 'warehouses' : sheet!.kind === 'room' ? 'cold-rooms' : 'locations'; let data: Record<string, unknown>;
    if (sheet!.kind === 'wh') data = { name: v.name, address: v.address || (upd ? null : undefined) };
    else if (sheet!.kind === 'room') data = { warehouse_id: v.wh, name: v.name, capacity_g: v.cap ? Math.round(num(v.cap) * 1_000_000) : upd ? null : undefined, temp_min_c: upd ? nn(v.tmin) : n(v.tmin), temp_max_c: upd ? nn(v.tmax) : n(v.tmax), humidity_min: upd ? nn(v.hmin) : n(v.hmin), humidity_max: upd ? nn(v.hmax) : n(v.hmax) };
    else { const wn = whs.rows.find((w) => w.id === v.wh)?.name ?? ''; const rn = rooms.rows.find((r) => r.id === v.room)?.name; const label = v.label || [wn, rn, v.zone, v.rack, v.shelf].filter(Boolean).join('/'); const e = (x: string) => x || (upd ? null : undefined);
      data = { warehouse_id: v.wh, cold_room_id: v.room || (upd ? null : undefined), zone: e(v.zone), rack: e(v.rack), shelf: e(v.shelf), label, capacity_g: v.cap ? kgToG(v.cap) : upd ? null : undefined }; }
    prime(upd ? await op.run('crud.update', { entity, id: row.id, data }) : await op.run('crud.create', { entity, data: { id: crypto.randomUUID(), ...data } }));
  };
  const del = async () => prime(await op.run('crud.delete', { entity: sheet!.kind === 'wh' ? 'warehouses' : sheet!.kind === 'room' ? 'cold-rooms' : 'locations', id: sheet!.row.id }));
  const fields: Record<'wh' | 'room' | 'loc', FieldDef[]> = {
    wh: [F('name', t('f.name'), { req: true }), F('address', t('f.address'))],
    room: [F('wh', t('nav.warehouses'), { type: 'select', options: whs.options, req: true }), F('name', t('f.name'), { req: true }), F('cap', t('wh.capacityTons'), { type: 'number' }), F('tmin', t('wh.tmin'), { type: 'number', half: true }), F('tmax', t('wh.tmax'), { type: 'number', half: true }), F('hmin', t('wh.hmin'), { type: 'number', half: true }), F('hmax', t('wh.hmax'), { type: 'number', half: true })],
    loc: [F('wh', t('nav.warehouses'), { type: 'select', options: whs.options, req: true }), F('room', t('nav.coldrooms'), { type: 'select', options: [{ value: '', label: '—' }, ...rooms.options] }), F('zone', t('wh.zone'), { half: true }), F('rack', t('wh.rack'), { half: true }), F('shelf', t('wh.shelf'), { half: true }), F('cap', t('wh.capacityKg'), { type: 'number', half: true }), F('label', t('wh.label'), { hint: t('wh.labelHint') })],
  };
  const initial = (): Record<string, string> => { const r = sheet?.row; if (!r) return {}; if (sheet!.kind === 'wh') return { name: r.name, address: str(r, 'address') };
    if (sheet!.kind === 'room') return { wh: r.warehouse_id, name: r.name, cap: r.capacity_g ? String(r.capacity_g / 1_000_000) : '', tmin: str(r, 'temp_min_c'), tmax: str(r, 'temp_max_c'), hmin: str(r, 'humidity_min'), hmax: str(r, 'humidity_max') };
    return { wh: r.warehouse_id, room: str(r, 'cold_room_id'), zone: str(r, 'zone'), rack: str(r, 'rack'), shelf: str(r, 'shelf'), cap: r.capacity_g ? String(r.capacity_g / 1000) : '', label: r.label }; };
  const group = (title: string, kind: 'wh' | 'room' | 'loc', rows: any[], icon: typeof WhIcon, show: (r: any) => string) => (
    <div className="space-y-2.5"><h3 className="text-[13px] font-bold uppercase tracking-wider text-forest/80">{title}</h3><AddBar onClick={() => { op.reset(); setSheet({ kind }); }}>{t(`wh.add_${kind}`)}</AddBar>
      {rows.length ? <ul className="space-y-2.5">{rows.map((r) => <li key={r.id}><ListItem icon={icon} onClick={() => { op.reset(); setSheet({ kind, row: r }); }} title={show(r)} subtitle={kind === 'loc' && r.capacity_g ? `${fmtKg(r.capacity_g, 'en')} ${t('common.kg')}` : kind === 'wh' ? r.address : undefined} /></li>)}</ul> : <Empty icon={icon}>{t('common.none')}</Empty>}</div>);
  return (
    <div className="space-y-5">
      {group(t('nav.warehouses'), 'wh', whs.rows, WhIcon, (w) => w.name)}
      {group(t('nav.coldrooms'), 'room', rooms.rows, Snowflake, (r) => r.name)}
      {group(t('wh.locations'), 'loc', locs.data ?? [], MapPin, (l) => l.label)}
      {sheet && <Sheet title={sheet.row ? t('common.edit') : t(`wh.add_${sheet.kind}`)} onClose={() => setSheet(null)}><Form key={`${sheet.kind}${sheet.row?.id ?? 'new'}`} fields={fields[sheet.kind]} initial={initial()} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={save} />
        {sheet.row && <div className="mt-3"><DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={del}>{t('common.remove')}</DangerButton></div>}</Sheet>}
    </div>
  );
}

/** Cold rooms: current conditions, limits, and manual temperature/humidity readings (sensor integration comes later). */
export function ColdRooms() {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const rooms = useGet<any[]>('/v1/cold-rooms'); const map = useGet<any[]>('/v1/warehouse/map'); const [sel, setSel] = useState<any | null>(null);
  const info = (id: string) => (map.data ?? []).flatMap((w: any) => w.cold_rooms).find((r: any) => r.id === id);
  async function save(v: Record<string, string>) {
    const o = await op.run('crud.create', { entity: 'temperature-records', data: { id: crypto.randomUUID(), cold_room_id: sel.id, temp_c: v.temp ? num(v.temp) : undefined, humidity: v.hum ? num(v.hum) : undefined, recorded_at: Date.now() } });
    if (o.state === 'confirmed') { await Promise.all([rooms.reload(), map.reload()]); setSel(null); }
  }
  if (rooms.loading && !rooms.data) return <Spinner />;
  if (!(rooms.data ?? []).length) return <Empty>{t('wh.noneYet')}</Empty>;
  return (
    <div className="space-y-2">{(rooms.data ?? []).map((r) => { const i = info(r.id); return (
      <Card key={r.id} className="space-y-2"><div className="flex items-center justify-between"><span className="flex items-center gap-2 font-semibold"><Snowflake size={16} className="text-leaf" aria-hidden />{r.name}</span>{i && <span className="flex items-center gap-1.5 text-xs"><Dot c={i.colour} />{fmtPct(i.occupancy_pct, lang)}</span>}</div>
        <div className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={i?.alarm ? 'bad' : r.current_temp_c === null ? 'neutral' : 'ok'}><Thermometer size={12} className="me-1 inline" aria-hidden />{r.current_temp_c ?? '—'}°C</Badge>{r.current_humidity !== null && <Badge>{r.current_humidity}%</Badge>}<Badge tone="info">{r.temp_min_c ?? '—'}…{r.temp_max_c ?? '—'}°C</Badge></div>
        <div className="text-xs text-muted">{r.reading_at ? `${t('wh.lastReading')}: ${fmtDate(Number(r.reading_at), lang)}` : t('wh.noReading')}</div>
        <Button variant="ghost" className="w-full" onClick={() => { op.reset(); setSel(r); }}>{t('wh.recordReading')}</Button></Card>); })}
      {sel && <Sheet title={`${sel.name} · ${t('wh.recordReading')}`} onClose={() => setSel(null)}><Form fields={[{ name: 'temp', label: t('wh.tempC'), type: 'number', half: true }, { name: 'hum', label: t('wh.humidityPct'), type: 'number', half: true }]} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={save} /></Sheet>}
    </div>
  );
}
