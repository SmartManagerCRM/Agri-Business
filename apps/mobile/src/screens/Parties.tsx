import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Phone, FileText } from 'lucide-react';
import { call } from '../api/client';
import { useGet } from '../api/data';
import { useOp, useLang } from '../lib/hooks';
import { fmtDate, fmtMoney } from '../lib/format';
import { num } from '../lib/units';
import { Badge, Button, Card, Empty, ErrorNote, Form, OutcomeBanner, Sheet, Spinner, Field, type FieldDef } from '../ui/kit';

/** Suppliers and customers share one screen: same fields, different endpoint and statement. */
export function Parties({ kind }: { kind: 'suppliers' | 'customers' }) {
  const { t } = useTranslation(); const lang = useLang(); const op = useOp();
  const list = useGet<any[]>(`/v1/${kind}`); const [sheet, setSheet] = useState<null | { row?: any }>(null); const [stmt, setStmt] = useState<any | null>(null); const [q, setQ] = useState('');
  const fields: FieldDef[] = [
    { name: 'name', label: t('f.name'), req: true }, { name: 'company', label: t('f.company') }, { name: 'contact_person', label: t('f.contact') },
    { name: 'phone', label: t('f.phone'), half: true }, { name: 'email', label: t('f.email'), half: true }, { name: 'address', label: t('f.address') },
    { name: 'country', label: t('f.country'), half: true }, { name: 'tax_id', label: t('f.taxId'), half: true },
    { name: 'payment_terms_days', label: t('f.terms'), type: 'number', hint: t('f.termsHint') },
    ...(kind === 'suppliers' ? [{ name: 'products_supplied', label: t('f.productsSupplied') } as FieldDef] : []),
    { name: 'notes', label: t('f.notes'), type: 'textarea' },
  ];
  async function save(v: Record<string, string>) {
    const data: Record<string, unknown> = {}; for (const f of fields) { const x = (v[f.name] ?? '').trim(); if (x !== '') data[f.name] = f.name === 'payment_terms_days' ? Math.round(num(x)) : x; else if (sheet?.row && sheet.row[f.name] != null) data[f.name] = null; }
    const o = sheet?.row ? await op.run('crud.update', { entity: kind, id: sheet.row.id, data }) : await op.run('crud.create', { entity: kind, data: { id: crypto.randomUUID(), ...data } });
    if (o.state !== 'failed') { await list.reload(); if (o.state === 'confirmed') setSheet(null); }
  }
  async function openStatement(id: string) { setStmt(await call(`/v1/${kind}/${id}/statement`)); }
  const rows = (list.data ?? []).filter((r) => !q || [r.name, r.company, r.phone].some((x) => String(x ?? '').toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="space-y-3">
      <div className="flex gap-2"><div className="flex-1"><Field label={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} /></div></div>
      <Button onClick={() => { op.reset(); setSheet({}); }} className="flex w-full items-center justify-center gap-2"><Plus size={18} aria-hidden />{t(kind === 'suppliers' ? 'f.addSupplier' : 'f.addCustomer')}</Button>
      {list.error && !list.data && <ErrorNote>{t(`errors.${list.error}`, { defaultValue: t('errors.server_error') })}</ErrorNote>}
      {list.loading && !list.data ? <Spinner /> : rows.length === 0 ? <Empty>{t('common.none')}</Empty> : (
        <ul className="space-y-2">{rows.map((r) => (
          <li key={r.id}><Card className="space-y-2">
            <button className="w-full text-start" onClick={() => { op.reset(); setSheet({ row: r }); }}>
              <div className="font-semibold">{r.name}{r.company ? ` · ${r.company}` : ''}</div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">{r.phone && <span className="flex items-center gap-1"><Phone size={12} aria-hidden />{r.phone}</span>}{r.country && <span>{r.country}</span>}{r.payment_terms_days > 0 && <Badge>{t('f.termsShort', { n: r.payment_terms_days })}</Badge>}</div>
            </button>
            <button onClick={() => openStatement(r.id)} className="flex min-h-10 items-center gap-1.5 text-sm font-semibold text-leaf"><FileText size={16} aria-hidden />{t('f.statement')}</button>
          </Card></li>))}</ul>)}
      {sheet && <Sheet title={sheet.row ? sheet.row.name : t(kind === 'suppliers' ? 'f.addSupplier' : 'f.addCustomer')} onClose={() => setSheet(null)}>
        <Form fields={fields} initial={sheet.row ? Object.fromEntries(Object.entries(sheet.row).map(([k, v]) => [k, v == null ? '' : String(v)])) : {}} submit={t('common.save')} onSubmit={save} busy={op.busy} extra={<OutcomeBanner o={op.outcome} />} />
      </Sheet>}
      {stmt && <Sheet title={stmt.supplier?.name ?? stmt.customer?.name} onClose={() => setStmt(null)}>
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2 text-center">{Object.entries(stmt.totals).map(([k, v]) => <Card key={k} className="!p-3"><div className="text-[11px] uppercase text-muted">{t(`f.st_${k}`)}</div><div className={`text-sm font-semibold tabular-nums ${k === 'balance' && (v as number) > 0 ? 'text-danger' : 'text-forest'}`}>{fmtMoney(v as number, lang)}</div></Card>)}</div>
          <h3 className="text-sm font-semibold">{t(kind === 'suppliers' ? 'nav.purchases' : 'nav.sales')}</h3>
          {(stmt.lots ?? stmt.orders ?? []).map((x: any) => <div key={x.id} className="flex justify-between text-sm"><span>{x.lot_number ?? x.order_no}</span><span className="tabular-nums text-muted">{fmtMoney(x.goods ?? x.revenue, lang)}</span></div>)}
          <h3 className="text-sm font-semibold">{t('f.payments')}</h3>
          {stmt.payments.length === 0 ? <Empty>{t('common.none')}</Empty> : stmt.payments.map((p: any) => <div key={p.id} className="flex justify-between text-sm"><span>{fmtDate(p.paid_at, lang)} · {p.lot_number ?? p.order_no}</span><span className="tabular-nums">{fmtMoney(p.amount, lang)}</span></div>)}
        </div>
      </Sheet>}
    </div>
  );
}
