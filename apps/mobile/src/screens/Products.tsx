import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { call, ApiError } from '../api/client';
import { Button, Card, ErrorNote, Field, Spinner } from '../ui/kit';
import { Plus } from 'lucide-react';

const STORAGE = ['refrigerated', 'frozen', 'controlled_atmosphere', 'ambient'] as const;
export function Products() {
  const { t } = useTranslation();
  const [list, setList] = useState<any[] | null>(null); const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [f, setF] = useState({ name: '', sku: '', category: '', variety: '', origin: '', storageType: 'refrigerated', tempMinC: '', tempMaxC: '', maxStorageDays: '' });
  const load = () => call<any[]>('/v1/products').then(setList).catch((e) => setErr(t([`errors.${(e as ApiError).code}`, 'errors.server_error'])));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  async function add(e: FormEvent) {
    e.preventDefault(); setErr(null);
    if (!f.name.trim() || !f.sku.trim()) return setErr(t('errors.missing_fields'));
    const n = (v: string) => (v === '' ? null : Number(v));
    try {
      await call('/v1/products', { method: 'POST', body: JSON.stringify({ ...f, tempMinC: n(f.tempMinC), tempMaxC: n(f.tempMaxC), maxStorageDays: n(f.maxStorageDays) }) });
      setOpen(false); setF({ ...f, name: '', sku: '', variety: '', origin: '', category: '' }); load();
    } catch (x) { setErr(t([`errors.${(x as ApiError).code}`, 'errors.server_error'])); }
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="space-y-4">
      <Button onClick={() => setOpen(!open)} className="flex w-full items-center justify-center gap-2" aria-expanded={open}><Plus size={18} aria-hidden />{t('products.add')}</Button>
      {err && <ErrorNote>{err}</ErrorNote>}
      {open && (
        <form onSubmit={add} className="fade-in space-y-3 rounded-2xl bg-white p-4 shadow-card" noValidate>
          <Field label={t('products.name')} value={f.name} onChange={set('name')} />
          <Field label={t('products.sku')} value={f.sku} onChange={set('sku')} autoCapitalize="characters" />
          <div className="grid grid-cols-2 gap-3"><Field label={t('products.variety')} value={f.variety} onChange={set('variety')} /><Field label={t('products.origin')} value={f.origin} onChange={set('origin')} /></div>
          <Field label={t('products.category')} value={f.category} onChange={set('category')} />
          <div className="space-y-1.5"><label className="block text-sm font-medium" htmlFor="st">{t('products.storage')}</label>
            <select id="st" value={f.storageType} onChange={set('storageType')} className="w-full min-h-12 rounded-xl border border-fresh/40 bg-white px-4">{STORAGE.map((s) => <option key={s} value={s}>{t(`products.${s}`)}</option>)}</select></div>
          <div className="grid grid-cols-3 gap-3"><Field label={t('products.tmin')} inputMode="decimal" value={f.tempMinC} onChange={set('tempMinC')} /><Field label={t('products.tmax')} inputMode="decimal" value={f.tempMaxC} onChange={set('tempMaxC')} /><Field label={t('products.days')} inputMode="numeric" value={f.maxStorageDays} onChange={set('maxStorageDays')} /></div>
          <div className="flex gap-3"><Button type="submit" className="flex-1">{t('common.save')}</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>{t('common.cancel')}</Button></div>
        </form>)}
      {!list ? <Spinner /> : list.length === 0 ? <p className="py-8 text-center text-muted">{t('common.none')}</p> : (
        <ul className="space-y-2">{list.map((p) => (
          <li key={p.id}><Card className="flex items-center justify-between"><div><div className="font-semibold">{p.name}{p.variety ? ` · ${p.variety}` : ''}</div><div className="text-xs text-muted">{p.sku}{p.origin ? ` · ${p.origin}` : ''}</div></div>
            <span className="rounded-full bg-mint px-3 py-1 text-xs font-semibold text-forest">{t(`products.${p.storage_type}`)}</span></Card></li>))}</ul>)}
    </div>
  );
}
