import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, ApiError } from '../api/client';
import { fmtKg, fmtMoney } from '../lib/format';
import type { Lang } from '../i18n';
import { Card, ErrorNote, Spinner } from '../ui/kit';

export function Inventory() {
  const { t, i18n } = useTranslation(); const lang = i18n.language as Lang;
  const [rows, setRows] = useState<any[] | null>(null); const [names, setNames] = useState<Record<string, string>>({}); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    Promise.all([call<any[]>('/v1/inventory'), call<any[]>('/v1/products')])
      .then(([i, p]) => { setRows(i); setNames(Object.fromEntries(p.map((x) => [x.id, x.name]))); })
      .catch((e) => setErr(t([`errors.${(e as ApiError).code}`, 'errors.server_error'])));
  }, [t]);
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!rows) return <Spinner />;
  if (!rows.length) return <p className="py-10 text-center text-muted">{t('dashboard.empty')}</p>;
  return (
    <ul className="space-y-2">{rows.map((r, i) => (
      <li key={i}><Card className="flex items-center justify-between gap-3">
        <div className="min-w-0"><div className="truncate font-semibold">{names[r.product_id] ?? r.product_id}</div><div className="text-xs text-muted">{t('inventory.grade')} {r.grade} · {r.location_id}</div></div>
        <div className="text-end"><div className="font-semibold tabular-nums text-forest">{fmtKg(r.qty_g, lang)} {t('common.kg')}</div><div className="text-xs tabular-nums text-muted">{fmtMoney(r.cost_millimes, lang)}</div></div>
      </Card></li>))}</ul>
  );
}
