import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Snowflake, Thermometer, Plus } from 'lucide-react';
import { useGet } from '../api/data';
import { useLang, useOp, useOptions } from '../lib/hooks';
import { fmtDate, fmtKg, fmtPct } from '../lib/format';
import { kgToG, num } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Form, OutcomeBanner, Sheet, Spinner, Tabs, type FieldDef } from '../ui/kit';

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
  const { t } = useTranslation(); const op = useOp(); const whs = useOptions('/v1/warehouses', (w) => w.name); const rooms = useOptions('/v1/cold-rooms', (r) => r.name); const [sheet, setSheet] = useState<'wh' | 'room' | 'loc' | null>(null);
  const locs = useGet<any[]>('/v1/locations'); const prime = async (o: { state: string }) => { if (o.state === 'confirmed') { await Promise.all([whs.reload(), rooms.reload(), locs.reload()]); onChanged(); setSheet(null); } };
  const F = (name: string, label: string, extra: Partial<FieldDef> = {}): FieldDef => ({ name, label, ...extra });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-2">{(['wh', 'room', 'loc'] as const).map((k) => <Button key={k} variant="ghost" className="flex items-center justify-center gap-1" onClick={() => { op.reset(); setSheet(k); }}><Plus size={16} aria-hidden />{t(`wh.add_${k}`)}</Button>)}</div>
      <Card className="space-y-1"><h3 className="text-sm font-semibold">{t('nav.warehouses')}</h3>{whs.rows.length ? whs.rows.map((w) => <div key={w.id} className="text-sm">{w.name}{w.address ? <span className="text-muted"> · {w.address}</span> : null}</div>) : <Empty>{t('common.none')}</Empty>}</Card>
      <Card className="space-y-1"><h3 className="text-sm font-semibold">{t('wh.locations')}</h3>{(locs.data ?? []).length ? (locs.data ?? []).map((l) => <div key={l.id} className="flex justify-between text-sm"><span>{l.label}</span><span className="text-muted tabular-nums">{l.capacity_g ? `${fmtKg(l.capacity_g, 'en')} ${t('common.kg')}` : ''}</span></div>) : <Empty>{t('common.none')}</Empty>}</Card>
      {sheet === 'wh' && <Sheet title={t('wh.add_wh')} onClose={() => setSheet(null)}><Form fields={[F('name', t('f.name'), { req: true }), F('address', t('f.address'))]} submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={async (v) => prime(await op.run('crud.create', { entity: 'warehouses', data: { id: crypto.randomUUID(), name: v.name, address: v.address || undefined } }))} /></Sheet>}
      {sheet === 'room' && <Sheet title={t('wh.add_room')} onClose={() => setSheet(null)}><Form fields={[F('wh', t('nav.warehouses'), { type: 'select', options: whs.options, req: true }), F('name', t('f.name'), { req: true }), F('cap', t('wh.capacityTons'), { type: 'number' }), F('tmin', t('wh.tmin'), { type: 'number', half: true }), F('tmax', t('wh.tmax'), { type: 'number', half: true }), F('hmin', t('wh.hmin'), { type: 'number', half: true }), F('hmax', t('wh.hmax'), { type: 'number', half: true })]}
        submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={async (v) => { const n = (x: string) => (x === '' ? undefined : num(x)); prime(await op.run('crud.create', { entity: 'cold-rooms', data: { id: crypto.randomUUID(), warehouse_id: v.wh, name: v.name, capacity_g: v.cap ? Math.round(num(v.cap) * 1_000_000) : undefined, temp_min_c: n(v.tmin), temp_max_c: n(v.tmax), humidity_min: n(v.hmin), humidity_max: n(v.hmax) } })); }} /></Sheet>}
      {sheet === 'loc' && <Sheet title={t('wh.add_loc')} onClose={() => setSheet(null)}><Form fields={[F('wh', t('nav.warehouses'), { type: 'select', options: whs.options, req: true }), F('room', t('nav.coldrooms'), { type: 'select', options: [{ value: '', label: '—' }, ...rooms.options] }), F('zone', t('wh.zone'), { half: true }), F('rack', t('wh.rack'), { half: true }), F('shelf', t('wh.shelf'), { half: true }), F('cap', t('wh.capacityKg'), { type: 'number', half: true }), F('label', t('wh.label'), { hint: t('wh.labelHint') })]}
        submit={t('common.save')} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} onSubmit={async (v) => { const wn = whs.rows.find((w) => w.id === v.wh)?.name ?? ''; const rn = rooms.rows.find((r) => r.id === v.room)?.name; const label = v.label || [wn, rn, v.zone, v.rack, v.shelf].filter(Boolean).join('/');
          prime(await op.run('crud.create', { entity: 'locations', data: { id: crypto.randomUUID(), warehouse_id: v.wh, cold_room_id: v.room || undefined, zone: v.zone || undefined, rack: v.rack || undefined, shelf: v.shelf || undefined, label, capacity_g: v.cap ? kgToG(v.cap) : undefined } })); }} /></Sheet>}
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
