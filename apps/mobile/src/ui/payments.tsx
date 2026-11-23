import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, Printer, Trash2, Wallet } from 'lucide-react';
import { useLang, useOp } from '../lib/hooks';
import { fmtDate, fmtMoney } from '../lib/format';
import { dateToMs, moneyToM, msToDate, num } from '../lib/units';
import { DangerButton, ErrorNote, Form, IconButton, OutcomeBanner, Sheet, Avatar } from './kit';

const CURRENCIES = ['TND', 'EUR', 'USD', 'SAR', 'GBP'].map((c) => ({ value: c, label: c }));
/** Payments of a purchase lot or sales order, each one editable and deletable. */
export function PaymentList({ payments, refType, base, onChanged, onPrint }: { payments: any[]; refType: 'lot' | 'order'; base: string; onChanged: () => void | Promise<void>; onPrint?: (p: any) => void }) {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp(); const [edit, setEdit] = useState<any | null>(null); const [verr, setVerr] = useState<string | null>(null);
  async function save(v: Record<string, string>) {
    const amt = moneyToM(v.amount), fx = v.currency === base ? 1 : num(v.fx); if (!(amt > 0) || !(fx > 0)) return setVerr(t('f.invalidNumbers')); setVerr(null);
    const o = await op.run('payment.update', { paymentId: edit.id, refType, amountMillimes: amt, currency: v.currency, fxRate: fx, method: v.method, paidAt: dateToMs(v.date) });
    if (o.state === 'confirmed') { setEdit(null); await onChanged(); }
  }
  async function del(p: any) { const o = await op.run('payment.void', { paymentId: p.id, refType }); if (o.state === 'confirmed') { setEdit(null); await onChanged(); } }
  if (!payments.length) return null;
  return (
    <div className="space-y-2">
      <h3 className="text-[13px] font-bold uppercase tracking-wider text-forest/80">{t('f.payments')}</h3>
      {payments.map((p) => (
        <div key={p.id} className="flex items-center gap-3 rounded-2xl bg-white p-2.5 ring-1 ring-forest/[.04]">
          <Avatar icon={Wallet} size={36} />
          <div className="min-w-0 flex-1 text-sm"><div className="font-semibold tabular-nums">{fmtMoney(p.amount_millimes, lang)}</div><div className="truncate text-xs text-muted">{fmtDate(p.paid_at, lang)} · {t(`f.m_${p.method}`, { defaultValue: p.method })}</div></div>
          {onPrint && <IconButton icon={Printer} label={t('doc.receipt')} onClick={() => onPrint(p)} />}
          <IconButton icon={Pencil} label={t('common.edit')} onClick={() => { op.reset(); setVerr(null); setEdit(p); }} />
          <IconButton icon={Trash2} tone="danger" label={t('common.remove')} onClick={() => { if (window.confirm(t('common.confirmDelete'))) void del(p); }} />
        </div>))}
      {!edit && <OutcomeBanner o={op.outcome?.state === 'failed' ? op.outcome : null} />}
      {edit && <Sheet title={t('common.edit')} onClose={() => setEdit(null)}>
        <Form fields={[{ name: 'amount', label: t('f.amount'), type: 'number', req: true }, { name: 'currency', label: t('f.currency'), type: 'select', options: CURRENCIES, half: true }, { name: 'fx', label: t('f.fxRate', { base }), type: 'number', half: true, show: (v) => v.currency !== base },
          { name: 'method', label: t('f.method'), type: 'select', options: ['cash', 'bank', 'cheque', 'transfer'].map((m) => ({ value: m, label: t(`f.m_${m}`) })), half: true }, { name: 'date', label: t('f.date'), type: 'date', half: true }]}
          initial={{ amount: String((edit.orig_amount_millimes ?? edit.amount_millimes) / 1000), currency: edit.currency ?? base, fx: String(edit.fx_rate ?? 1), method: edit.method, date: msToDate(edit.paid_at) }}
          submit={t('common.save')} onSubmit={save} busy={op.busy} extra={<><OutcomeBanner o={op.outcome} />{verr && <ErrorNote>{verr}</ErrorNote>}</>} />
        <div className="mt-3"><DangerButton icon={Trash2} confirmText={t('common.confirmDelete')} onConfirm={() => del(edit)}>{t('common.remove')}</DangerButton></div>
      </Sheet>}
    </div>
  );
}
