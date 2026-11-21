import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, ApiError } from '../api/client';
import { fmtKg, fmtMoney, fmtTons } from '../lib/format';
import type { Lang } from '../i18n';
import { Card, Stat, Spinner, ErrorNote } from '../ui/kit';
import { Boxes, Layers, Wallet, ShieldCheck, ShieldAlert } from 'lucide-react';

interface Row { product_id: string; lot_id: string; qty_g: number; cost_millimes: number }
export function Dashboard() {
  const { t, i18n } = useTranslation(); const lang = i18n.language as Lang;
  const [d, setD] = useState<{ inv: Row[]; names: Record<string, string>; ok: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    (async () => {
      try {
        const [inv, prods, rec] = await Promise.all([call<Row[]>('/v1/inventory'), call<any[]>('/v1/products'), call<{ ok: boolean }>('/v1/inventory/reconcile')]);
        setD({ inv, names: Object.fromEntries(prods.map((p) => [p.id, p.name])), ok: rec.ok });
      } catch (e) { setErr(t([`errors.${(e as ApiError).code}`, 'errors.server_error'])); }
    })();
  }, [t]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!d) return <Spinner />;
  const total = d.inv.reduce((s, r) => s + r.qty_g, 0), cost = d.inv.reduce((s, r) => s + r.cost_millimes, 0);
  const lots = new Set(d.inv.map((r) => r.lot_id)).size;
  const byProd = Object.entries(d.inv.reduce<Record<string, number>>((a, r) => ((a[r.product_id] = (a[r.product_id] ?? 0) + r.qty_g), a), {})).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...byProd.map(([, q]) => q));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Stat label={t('dashboard.stored')} value={<>{fmtKg(total, lang)} <span className="text-sm font-medium text-muted">{t('common.kg')}</span></>} sub={`${fmtTons(total, lang)} ${t('common.tons')}`} />
        <Stat label={t('dashboard.lots')} value={lots} />
        <div className="col-span-2"><Stat label={t('dashboard.value')} value={fmtMoney(cost, lang)} /></div>
      </div>
      <Card className="flex items-center gap-3">
        {d.ok ? <ShieldCheck className="text-leaf" aria-hidden /> : <ShieldAlert className="text-danger" aria-hidden />}
        <div><div className="text-sm font-semibold">{t('dashboard.integrity')}</div><div className={`text-sm ${d.ok ? 'text-leaf' : 'text-danger'}`}>{d.ok ? t('dashboard.ok') : t('dashboard.bad')}</div></div>
      </Card>
      <Card>
        <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-forest"><Layers size={16} aria-hidden />{t('dashboard.byProduct')}</h2>
        {byProd.length === 0 ? <p className="text-sm text-muted">{t('dashboard.empty')}</p> : (
          <ul className="space-y-3">{byProd.map(([id, q]) => (
            <li key={id}><div className="mb-1 flex justify-between text-sm"><span>{d.names[id] ?? id}</span><span className="tabular-nums text-muted">{fmtKg(q, lang)} {t('common.kg')}</span></div>
              <div className="h-2.5 rounded-full bg-mint" role="img" aria-label={`${d.names[id]} ${fmtKg(q, lang)} ${t('common.kg')}`}><div className="h-full rounded-full bg-leaf" style={{ width: `${(q / max) * 100}%` }} /></div></li>))}</ul>)}
      </Card>
      <p className="flex items-center gap-2 text-xs text-muted"><Wallet size={14} aria-hidden />{t('dashboard.real')}</p>
      <span hidden><Boxes /></span>
    </div>
  );
}
