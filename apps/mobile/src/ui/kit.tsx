import { forwardRef, useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, CloudOff, Clock, Inbox, Plus, Search as SearchIcon, X as XIcon, type LucideIcon } from 'lucide-react';
import type { Outcome } from '../sync/engine';

/* ============================== surfaces ============================== */
export const Card = ({ children, className = '', onClick }: { children: ReactNode; className?: string; onClick?: () => void }) => onClick
  ? <button type="button" onClick={onClick} className={`press block w-full rounded-3xl bg-white p-4 text-start shadow-card ring-1 ring-forest/[.04] ${className}`}>{children}</button>
  : <div className={`rounded-3xl bg-white p-4 shadow-card ring-1 ring-forest/[.04] ${className}`}>{children}</div>;

const TONES = {
  green: { bg: 'bg-leaf-soft', fg: 'text-leaf' }, gold: { bg: 'bg-amber-soft', fg: 'text-gold-deep' }, rose: { bg: 'bg-rose-soft', fg: 'text-danger' },
  sky: { bg: 'bg-sky-soft', fg: 'text-sky-800' }, forest: { bg: 'bg-forest', fg: 'text-white' }, neutral: { bg: 'bg-mist', fg: 'text-muted' },
};
export type Tone = keyof typeof TONES;
/** Rounded icon tile used for list leading icons and KPI chips. */
export function Avatar({ icon: I, tone = 'green', size = 44 }: { icon: LucideIcon; tone?: Tone; size?: number }) {
  const t = TONES[tone]; return <span className={`grid shrink-0 place-items-center rounded-2xl ${t.bg} ${t.fg}`} style={{ width: size, height: size }} aria-hidden><I size={size * 0.48} strokeWidth={2} /></span>;
}

/* ============================== buttons ============================== */
export function Button({ variant = 'primary', className = '', ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'ghost' | 'danger' | 'outline' }) {
  const v = {
    primary: 'bg-brand text-white shadow-md shadow-forest/25 disabled:opacity-45 disabled:shadow-none',
    ghost: 'bg-leaf-soft text-forest active:bg-sage disabled:opacity-45',
    danger: 'bg-rose-soft text-danger active:bg-danger/20 disabled:opacity-45',
    outline: 'bg-white text-forest ring-1 ring-line active:bg-mist disabled:opacity-45',
  }[variant];
  return <button {...p} className={`press min-h-12 rounded-2xl px-5 text-[15px] font-semibold ${v} ${className}`} />;
}
export function IconButton({ icon: I, label, onClick, tone = 'neutral', disabled }: { icon: LucideIcon; label: string; onClick: () => void; tone?: 'neutral' | 'danger' | 'green'; disabled?: boolean }) {
  const c = { neutral: 'bg-mist text-forest', danger: 'bg-rose-soft text-danger', green: 'bg-leaf-soft text-leaf' }[tone];
  return <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label} className={`press grid size-10 place-items-center rounded-xl ${c} disabled:opacity-40`}><I size={18} aria-hidden /></button>;
}
/** The primary "add something" control: an inviting dashed card instead of a heavy full-width button. */
export function AddBar({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return <button type="button" onClick={onClick} className="press flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-fresh/60 bg-leaf-soft/50 text-[15px] font-semibold text-leaf active:bg-leaf-soft"><span className="grid size-7 place-items-center rounded-full bg-leaf text-white"><Plus size={16} aria-hidden /></span>{children}</button>;
}

/* ============================== inputs ============================== */
const ctl = 'w-full min-h-12 rounded-2xl border border-line bg-white px-4 text-[15px] text-ink outline-none transition focus:border-leaf focus:ring-4 focus:ring-leaf/15 placeholder:text-muted/60';
export const Field = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }>(
  function Field({ label, hint, error, className = '', ...p }, ref) {
    const id = useId();
    return (
      <div className="space-y-1.5">
        <label htmlFor={id} className="block text-[13px] font-semibold text-ink/80">{label}</label>
        <input id={id} ref={ref} aria-invalid={!!error} aria-describedby={hint || error ? `${id}-d` : undefined} {...p} className={`${ctl} ${error ? '!border-danger' : ''} ${className}`} />
        {(hint || error) && <p id={`${id}-d`} className={`text-xs ${error ? 'text-danger' : 'text-muted'}`}>{error ?? hint}</p>}
      </div>
    );
  });
export function Select({ label, options, hint, className = '', ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; options: { value: string; label: string }[]; hint?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5"><label htmlFor={id} className="block text-[13px] font-semibold text-ink/80">{label}</label>
      <div className="relative"><select id={id} {...p} className={`${ctl} appearance-none pe-10 ${className}`}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        <ChevronDown size={18} aria-hidden className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-muted" /></div>
      {hint && <p className="text-xs text-muted">{hint}</p>}</div>
  );
}
export function TextArea({ label, className = '', ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return <div className="space-y-1.5"><label htmlFor={id} className="block text-[13px] font-semibold text-ink/80">{label}</label><textarea id={id} rows={3} {...p} className={`${ctl} py-3 ${className}`} /></div>;
}

/* ============================== feedback ============================== */
export function Badge({ tone = 'neutral', children }: { tone?: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; children: ReactNode }) {
  const c = { ok: 'bg-leaf-soft text-leaf', warn: 'bg-amber-soft text-gold-deep', bad: 'bg-rose-soft text-danger', info: 'bg-sky-soft text-sky-800', neutral: 'bg-mist text-muted' }[tone];
  return <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${c}`}>{children}</span>;
}
export const ErrorNote = ({ children }: { children: ReactNode }) =>
  <div role="alert" className="flex items-start gap-2 rounded-2xl bg-rose-soft px-4 py-3 text-sm text-danger"><AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{children}</span></div>;
/** Loading placeholder: skeleton cards instead of a lone spinner. */
export const Spinner = () => <div role="status" aria-label="loading" className="space-y-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-20" style={{ opacity: 1 - i * 0.2 }} />)}</div>;
export function Empty({ children, icon: I = Inbox }: { children: ReactNode; icon?: LucideIcon }) {
  return <div className="flex flex-col items-center gap-3 py-10 text-center"><span className="grid size-16 place-items-center rounded-full bg-leaf-soft text-leaf"><I size={28} aria-hidden /></span><p className="max-w-xs text-sm text-muted">{children}</p></div>;
}
export const ClockHint = ({ children }: { children: ReactNode }) => <p className="flex items-center gap-1.5 text-xs text-muted"><Clock size={14} aria-hidden />{children}</p>;

/** The four honest states of a write: saved here, waiting, confirmed by the server, or failed (with the reason). */
export function OutcomeBanner({ o }: { o: Outcome | null }) {
  const { t } = useTranslation(); if (!o) return null;
  if (o.state === 'confirmed') return <div role="status" className="flex items-center gap-2 rounded-2xl bg-leaf-soft px-4 py-3 text-sm font-medium text-forest"><CheckCircle2 size={18} aria-hidden />{t('sync.confirmed')}</div>;
  if (o.state === 'pending') return <div role="status" className="flex items-start gap-2 rounded-2xl bg-amber-soft px-4 py-3 text-sm text-gold-deep"><CloudOff size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{t('sync.local')} — {t('sync.pending')}{o.detail ? <span className="mt-1 block text-xs opacity-80">{t('sync.error')}: {o.detail}</span> : null}</span></div>;
  return <div role="alert" className="flex items-start gap-2 rounded-2xl bg-rose-soft px-4 py-3 text-sm text-danger"><AlertTriangle size={18} aria-hidden className="mt-0.5 shrink-0" /><span>{t('sync.failed')}: {t(`errors.${o.code}`, { defaultValue: o.message || o.code })}</span></div>;
}

/* ============================== layout ============================== */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-30 flex flex-col justify-end" role="dialog" aria-modal="true" aria-label={title}>
      <button className="backdrop-in flex-1 bg-forest/45 backdrop-blur-[2px]" onClick={onClose} aria-label={t('common.cancel')} />
      <div className="sheet-in mx-auto flex max-h-[92%] w-full max-w-3xl flex-col rounded-t-[28px] bg-paper shadow-2xl">
        <div className="flex justify-center pt-2.5"><span className="h-1.5 w-11 rounded-full bg-forest/15" aria-hidden /></div>
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-2"><h2 className="truncate text-lg font-bold tracking-tight text-forest">{title}</h2><button onClick={onClose} aria-label={t('common.cancel')} className="press grid size-10 shrink-0 place-items-center rounded-full bg-mist text-muted"><XIcon size={18} aria-hidden /></button></div>
        <div className="overflow-y-auto px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-1">{children}</div>
      </div>
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void }) {
  return <div role="tablist" className="no-scrollbar flex gap-1 overflow-x-auto rounded-2xl bg-sage/60 p-1">{tabs.map((x) => <button key={x.id} role="tab" aria-selected={value === x.id} onClick={() => onChange(x.id)} className={`press min-h-10 flex-1 whitespace-nowrap rounded-xl px-3.5 text-[13px] font-semibold ${value === x.id ? 'bg-white text-forest shadow-sm' : 'text-forest/65'}`}>{x.label}</button>)}</div>;
}
export function SectionTitle({ icon: I, children, action }: { icon?: LucideIcon; children: ReactNode; action?: ReactNode }) {
  return <div className="flex items-center justify-between gap-2 pt-1"><h2 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wider text-forest/80">{I && <I size={15} aria-hidden className="text-leaf" />}{children}</h2>{action}</div>;
}
/** A row for lists: icon avatar, title, subtitle, trailing value; tappable when onClick is given. */
export function ListItem({ icon, tone = 'green', title, subtitle, meta, trailing, onClick, badges }: { icon?: LucideIcon; tone?: Tone; title: ReactNode; subtitle?: ReactNode; meta?: ReactNode; trailing?: ReactNode; onClick?: () => void; badges?: ReactNode }) {
  const body = (
    <div className="flex items-center gap-3.5">
      {icon && <Avatar icon={icon} tone={tone} />}
      <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-semibold text-ink">{title}</div>{subtitle && <div className="mt-0.5 truncate text-[13px] text-muted">{subtitle}</div>}{meta && <div className="mt-0.5 text-xs text-muted">{meta}</div>}{badges && <div className="mt-1.5 flex flex-wrap gap-1.5">{badges}</div>}</div>
      {trailing !== undefined ? <div className="shrink-0 text-end text-sm font-semibold tabular-nums text-forest">{trailing}</div> : null}
      {onClick && trailing === undefined && <ChevronRight size={18} aria-hidden className="shrink-0 text-muted/60 rtl:rotate-180" />}
    </div>
  );
  return onClick
    ? <button type="button" onClick={onClick} className="press w-full rounded-3xl bg-white p-3.5 text-start shadow-card ring-1 ring-forest/[.04]">{body}</button>
    : <div className="rounded-3xl bg-white p-3.5 shadow-card ring-1 ring-forest/[.04]">{body}</div>;
}
export function KpiTile({ icon, label, value, sub, tone = 'green', negative, onClick }: { icon: LucideIcon; label: string; value: ReactNode; sub?: ReactNode; tone?: Tone; negative?: boolean; onClick?: () => void }) {
  const Wrap: any = onClick ? 'button' : 'div';
  return (
    <Wrap type={onClick ? 'button' : undefined} onClick={onClick} className={`h-full w-full rounded-3xl bg-white p-3.5 text-start shadow-card ring-1 ring-forest/[.04] ${onClick ? 'press' : ''}`}>
      <Avatar icon={icon} tone={negative ? 'rose' : tone} size={36} />
      <div className="mt-2.5 text-[11px] font-semibold uppercase leading-tight tracking-wide text-muted">{label}</div>
      <div className={`mt-0.5 text-[19px] font-bold leading-snug tracking-tight tabular-nums ${negative ? 'text-danger' : 'text-forest'}`}>{value}</div>
      {sub && <div className="mt-1 text-[11px] leading-snug text-muted">{sub}</div>}
    </Wrap>
  );
}
/** Legacy stat card (kept for screens not yet migrated). */
export const Stat = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => (
  <Card className="fade-in"><div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div><div className="mt-1 text-2xl font-semibold tracking-tight text-forest tabular-nums">{value}</div>{sub && <div className="mt-1 text-xs text-muted">{sub}</div>}</Card>
);
/** Row of small icon buttons (edit / delete) shown at the end of a record. */
export const RowActions = ({ children }: { children: ReactNode }) => <div className="flex items-center gap-2">{children}</div>;

/* ============================== declarative form ============================== */
export interface FieldDef { name: string; label: string; type?: 'text' | 'number' | 'date' | 'select' | 'textarea' | 'password'; options?: { value: string; label: string }[]; req?: boolean; hint?: string; placeholder?: string; show?: (v: Record<string, string>) => boolean; half?: boolean }
export function Form({ fields, initial = {}, submit, onSubmit, busy, extra }: { fields: FieldDef[]; initial?: Record<string, string>; submit: string; onSubmit: (v: Record<string, string>) => void | Promise<void>; busy?: boolean; extra?: ReactNode }) {
  const { t } = useTranslation();
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] ?? (f.type === 'select' ? f.options?.[0]?.value ?? '' : '')])));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const vis = fields.filter((f) => !f.show || f.show(v));
  function go(e: React.FormEvent) {
    e.preventDefault(); const er: Record<string, string> = {};
    // a select whose options arrived after the form opened still shows its first option, so submit that value too
    const out: Record<string, string> = { ...v }; for (const f of fields) if (f.type === 'select' && !out[f.name]) out[f.name] = f.options?.[0]?.value ?? '';
    for (const f of vis) if (f.req && !String(out[f.name] ?? '').trim()) er[f.name] = t('common.required');
    setErrs(er); if (Object.keys(er).length) return; void onSubmit(out);
  }
  const set = (n: string) => (e: { target: { value: string } }) => setV({ ...v, [n]: e.target.value });
  const render = (f: FieldDef) => f.type === 'select' ? <Select key={f.name} label={f.label} options={f.options ?? []} value={v[f.name]} onChange={set(f.name)} hint={f.hint} />
    : f.type === 'textarea' ? <TextArea key={f.name} label={f.label} value={v[f.name]} onChange={set(f.name)} />
    : <Field key={f.name} label={f.label} type={f.type === 'date' ? 'date' : f.type === 'password' ? 'password' : 'text'} inputMode={f.type === 'number' ? 'decimal' : undefined} placeholder={f.placeholder} hint={f.hint} error={errs[f.name]} value={v[f.name]} onChange={set(f.name)} autoComplete="off" />;
  const rows: FieldDef[][] = []; for (const f of vis) { const last = rows[rows.length - 1]; if (f.half && last && last.length === 1 && last[0].half) last.push(f); else rows.push([f]); }
  return (
    <form onSubmit={go} className="space-y-3.5" noValidate>
      {rows.map((r, i) => r.length === 2 ? <div key={i} className="grid grid-cols-2 gap-3">{r.map(render)}</div> : render(r[0]))}
      {extra}
      <Button type="submit" disabled={busy} className="w-full">{busy ? t('common.loading') : submit}</Button>
    </form>
  );
}

/** Destructive action with a native confirmation; used for delete / undo everywhere. */
export function DangerButton({ children, confirmText, onConfirm, disabled, icon: I }: { children: ReactNode; confirmText: string; onConfirm: () => void | Promise<void>; disabled?: boolean; icon?: LucideIcon }) {
  return <Button type="button" variant="danger" disabled={disabled} className="flex w-full items-center justify-center gap-2" onClick={() => { if (window.confirm(confirmText)) void onConfirm(); }}>{I && <I size={18} aria-hidden />}{children}</Button>;
}
export const Search = ({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) => (
  <div className="relative"><SearchIcon size={17} aria-hidden className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted" /><input aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className="min-h-12 w-full rounded-2xl border border-line bg-white ps-11 pe-4 text-[15px] outline-none transition focus:border-leaf focus:ring-4 focus:ring-leaf/15" /></div>
);
