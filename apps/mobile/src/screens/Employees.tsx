import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { call, ApiError } from '../api/client';
import { Button, Card, ErrorNote, Spinner } from '../ui/kit';

export function Employees() {
  const { t } = useTranslation();
  const [devs, setDevs] = useState<any[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const load = () => call<any[]>('/v1/devices').then(setDevs).catch((e) => setErr(t([`errors.${(e as ApiError).code}`, 'errors.server_error'])));
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);
  const revoke = async (id: string) => { await call(`/v1/devices/${id}/revoke`, { method: 'POST', body: '{}' }).catch(() => {}); load(); };
  if (err) return <ErrorNote>{err}</ErrorNote>;
  if (!devs) return <Spinner />;
  return (
    <div className="space-y-3"><h2 className="text-sm font-semibold text-forest">{t('employees.devices')}</h2>
      {devs.map((d) => (
        <Card key={d.id} className="flex items-center justify-between gap-3">
          <div><div className="font-semibold">{d.name || d.id.slice(0, 8)}</div><div className={`text-xs ${d.revoked ? 'text-danger' : 'text-leaf'}`}>{d.revoked ? t('employees.revoked') : t('employees.active')}</div></div>
          {!d.revoked && <Button variant="danger" onClick={() => revoke(d.id)}>{t('employees.revoke')}</Button>}
        </Card>))}
    </div>
  );
}
