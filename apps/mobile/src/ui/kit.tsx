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
