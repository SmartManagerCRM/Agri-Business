import { type ReactNode, type InputHTMLAttributes, type ButtonHTMLAttributes, forwardRef, useId } from 'react';

export const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) =>
  <div className={`rounded-2xl bg-white shadow-card p-4 ${className}`}>{children}</div>;

export function Button({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' }) {
  const v = { primary: 'bg-forest text-white active:bg-leaf disabled:bg-forest/40', ghost: 'bg-mint text-forest active:bg-fresh/30', danger: 'bg-danger/10 text-danger active:bg-danger/20' }[variant];
  return <button {...p} className={`min-h-12 rounded-xl px-5 text-[15px] font-semibold transition-colors ${v} ${className}`} />;
}
export const Field = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }>(
  function Field({ label, hint, error, className = '', ...p }, ref) {
    const id = useId();
    return (
      <div className="space-y-1.5">
        <label htmlFor={id} className="block text-sm font-medium text-ink">{label}</label>
        <input id={id} ref={ref} aria-invalid={!!error} aria-describedby={hint || error ? `${id}-d` : undefined} {...p}
          className={`w-full min-h-12 rounded-xl border bg-white px-4 text-[15px] placeholder:text-muted/70 ${error ? 'border-danger' : 'border-fresh/40'} ${className}`} />
        {(hint || error) && <p id={`${id}-d`} className={`text-xs ${error ? 'text-danger' : 'text-muted'}`}>{error ?? hint}</p>}
      </div>
    );
  });
export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => (
  <Card className="fade-in"><div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
    <div className="mt-1 text-2xl font-semibold tracking-tight text-forest tabular-nums">{value}</div>{sub && <div className="mt-1 text-xs text-muted">{sub}</div>}</Card>
);
export const ErrorNote = ({ children }: { children: ReactNode }) =>
  <div role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger">{children}</div>;
export const Spinner = () => <div role="status" className="mx-auto my-10 size-8 animate-spin rounded-full border-4 border-mint border-t-leaf" />;

/* ---------- additional building blocks ---------- */
import { useEffect as useEffectK, useState as useStateK, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useTranslation as useT } from 'react-i18next';
import { X as XIcon, CloudOff, CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import type { Outcome } from '../sync/engine';

export function Select({ label, options, hint, className = '', ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: { value: string; label: string }[]; hint?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label>
      <select id={id} {...p} className={`w-full min-h-12 rounded-xl border border-fresh/40 bg-white px-3 text-[15px] ${className}`}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      {hint && <p className="text-xs text-muted">{hint}</p>}</div>
  );
}
export function TextArea({ label, className = '', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-sm font-medium">{label}</label><textarea id={id} rows={3} {...p} className={`w-full rounded-xl border border-fresh/40 bg-white px-4 py-3 text-[15px] ${className}`} /></div>;
}
export function Badge({ tone = 'neutral', children }: { tone?: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; children: ReactNode }) {
  const c = { ok: 'bg-mint text-forest', warn: 'bg-gold/20 text-gold-deep', bad: 'bg-danger/10 text-danger', info: 'bg-blue-50 text-blue-800', neutral: 'bg-black/5 text-muted' }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${c}`}>{children}</span>;
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="py-8 text-center text-sm text-muted">{children}</p>;
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useT();
  useEffectK(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button className="flex-1 bg-forest/40" onClick={onClose} aria-label={t('common.cancel')} />
      <div className="fade-in max-h-[92%] overflow-y-auto rounded-t-3xl bg-paper p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-semibold text-forest">{title}</h2><button onClick={onClose} aria-label={t('common.cancel')} className="grid size-11 place-items-center"><XIcon aria-hidden /></button></div>
        {children}
      </div>
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return <div role="tablist" className="flex gap-1 overflow-x-auto rounded-2xl bg-mint p-1">{tabs.map((x) => <button key={x.id} role="tab" aria-selected={value === x.id} onClick={() => onChange(x.id)} className={`min-h-10 flex-1 whitespace-nowrap rounded-xl px-3 text-sm font-semibold ${value === x.id ? 'bg-white text-forest shadow-sm' : 'text-forest/70'}`}>{x.label}</button>)}</div>;
}
/** The four honest states of a write: saved here, waiting, confirmed by the server, or failed (with the reason). */
export function OutcomeBanner({ o }: { o: Outcome | null }) {
  const { t } = useT(); if (!o) return null;
  if (o.state === 'confirmed') return <div role="status" className="flex items-center gap-2 rounded-xl bg-mint px-4 py-3 text-sm text-forest"><CheckCircle2 size={18} aria-hidden />{t('sync.confirmed')}</div>;
  if (o.state === 'pending') return <div role="status" className="flex items-start gap-2 rounded-xl bg-gold/20 px-4 py-3 text-sm text-gold-deep"><CloudOff size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{t('sync.local')} — {t('sync.pending')}{o.detail ? <span className="mt-1 block text-xs opacity-80">{t('sync.error')}: {o.detail}</span> : null}</span></div>;
  return <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 px-4 py-3 text-sm text-danger"><AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{t('sync.failed')}: {t(`errors.${o.code}`, { defaultValue: o.message || o.code })}</span></div>;
}
export const ClockHint = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-1.5 text-xs text-muted"><Clock size={14} aria-hidden />{children}</p>;

/* ---------- declarative form ---------- */
export interface FieldDef { name: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'password'; options?: { value: string; label: string }[]; req?: boolean; hint?: string; placeholder?: string; show?: (v: Record<string, string>) => boolean; half?: boolean }
export function Form({ fields, initial = {}, submit, onSubmit, busy, extra }: { fields: FieldDef[]; initial?: Record<string, string>; submit: string; onSubmit: (v: Record<string, string>) => void | Promise<void>; busy?: boolean; extra?: ReactNode }) {
  const { t } = useT();
  const [v, setV] = useStateK<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'select' ? f.options?.[0]?.value ?? '' : '')])));
  const [errs, setErrs] = useStateK<Record<string, string>>({});
  const vis = fields.filter((f) => !f.show || f.show(v));
  function go(e: React.FormEvent) {
    e.preventDefault(); const er: Record<string, string> = {};
    for (const f of vis) if (f.req && !String(v[f.name] ?? '').trim()) er[f.name] = t('common.required');
    setErrs(er); if (Object.keys(er).length) return; void onSubmit(v);
  }
  const set = (n: string) => (e: { target: { value: string } }) => setV({ ...v, [n]: e.target.value });
  const render = (f: FieldDef) => f.type === 'select' ? <Select key={f.name} label={f.label} options={f.options ?? []} value={v[f.name]} onChange={set(f.name)} hint={f.hint} />
    : f.type === 'textarea' ? <TextArea key={f.name} label={f.label} value={v[f.name]} onChange={set(f.name)} />
    : <Field key={f.name} label={f.label} type={f.type === 'date' ? 'date' : f.type === 'password' ? 'password' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} placeholder={f.placeholder} hint={f.hint} error={errs[f.name]} value={v[f.name]} onChange={set(f.name)} autoComplete="off" />;
  const rows: FieldDef[][] = []; for (const f of vis) { const last = rows[rows.length - 1]; if (f.half && last && last.length === 1 && last[0].half) last.push(f); else rows.push([f]); }
  return (
    <form onSubmit={go} className="space-y-3" noValidate>
      {rows.map((r, i) => r.length === 2 ? <div key={i} className="grid grid-cols-2 gap-3">{r.map(render)}</div> : render(r[0]))}
      {extra}
      <Button type="submit" disabled={busy} className="w-full">{busy ? t('common.loading') : submit}</Button>
    </form>
  );
}
