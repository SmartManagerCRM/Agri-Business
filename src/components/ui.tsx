import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";
import { getT } from "@/lib/i18n/server";

export const cx = clsx;

export async function PageHeader({ title, subtitle, actions, back }: { title: string; subtitle?: string; actions?: ReactNode; back?: { href: string; label: string } }) {
  const t = await getT();
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3 no-print">
      <div>
        {back && <Link href={back.href} className="mb-1 inline-block text-xs text-brand-700 hover:underline">← {t(back.label)}</Link>}
        <h1 className="text-xl font-bold text-brand-900 sm:text-2xl">{t(title)}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, pad = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={clsx("card", className)}>
      {(title || actions) && (
        <header className="flex items-center justify-between gap-2 border-b border-[var(--line)] px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          <div className="flex gap-2">{actions}</div>
        </header>
      )}
      <div className={pad ? "p-4" : ""}>{children}</div>
    </section>
  );
}

const TONES: Record<string, string> = {
  green: "bg-brand-100 text-brand-800", orange: "bg-orange-100 text-orange-800", red: "bg-red-100 text-red-700", gray: "bg-slate-100 text-slate-700", blue: "bg-sky-100 text-sky-800", yellow: "bg-amber-100 text-amber-800",
};
export function Badge({ children, tone = "gray" }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return <span className={clsx("badge", TONES[tone])}>{children}</span>;
}

export const STATUS_TONE: Record<string, keyof typeof TONES> = {
  empty: "gray", occupied: "green", reserved: "blue", cleaning: "yellow", damaged: "red", maintenance: "orange", lost: "red",
  paid: "green", partial: "yellow", unpaid: "red", received: "green", pending_reception: "orange", cancelled: "gray", ordered: "blue", closed: "gray", void: "gray",
  quotation: "gray", confirmed: "blue", partially_delivered: "yellow", delivered: "green", operational: "green", offline: "red",
  trial: "yellow", active: "green", suspended: "red", past_due: "red", expired: "red", open: "orange", in_progress: "blue", resolved: "green",
  sell_now: "red", sell_soon: "orange", keep_storing: "green", inspect: "yellow", review: "gray", low: "green", medium: "yellow", high: "red",
  info: "blue", warning: "yellow", critical: "red",
};
export async function StatusBadge({ value }: { value: string }) {
  const t = await getT();
  return <Badge tone={STATUS_TONE[value] ?? "gray"}>{t(value.replaceAll("_", " "))}</Badge>;
}

export function Stat({ label, value, hint, tone, href, estimate }: { label: string; value: ReactNode; hint?: ReactNode; tone?: "good" | "bad" | "warn"; href?: string; estimate?: boolean }) {
  const body = (
    <div className={clsx("card h-full p-4", href && "transition hover:border-brand-400 hover:shadow")}>
      <div className="flex items-center justify-between gap-1">
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div>
        {estimate && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">EST.</span>}
      </div>
      <div className={clsx("mt-1 text-xl font-bold sm:text-2xl", tone === "good" && "text-brand-700", tone === "bad" && "text-red-600", tone === "warn" && "text-accent-600")}>{value}</div>
      {hint && <div className="mt-0.5 text-xs text-slate-500">{hint}</div>}
    </div>
  );
  return href ? <Link href={href} className="block">{body}</Link> : body;
}

export type Col<T> = { key: string; label: string; render?: (row: T) => ReactNode; align?: "end" | "start"; className?: string };

export async function DataTable<T extends object>({ cols, rows, empty, rowHref }: { cols: Col<T>[]; rows: T[]; empty?: string; rowHref?: (r: T) => string }) {
  const t = await getT();
  if (!rows.length) return <p className="px-4 py-8 text-center text-sm text-slate-500">{t(empty ?? "No records yet.")}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse">
        <thead><tr>{cols.map((c) => <th key={c.key} className={clsx("th", c.align === "end" && "!text-end")}>{t(c.label)}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={((r as Record<string, unknown>).id as string) ?? i} className="hover:bg-brand-50/50">
              {cols.map((c, ci) => {
                const content = c.render ? c.render(r) : ((r as Record<string, unknown>)[c.key] as ReactNode) ?? "—";
                return <td key={c.key} className={clsx("td", c.align === "end" && "text-end tabular-nums", c.className)}>
                  {rowHref && ci === 0 ? <Link href={rowHref(r)} className="font-medium text-brand-700 hover:underline">{content}</Link> : content}
                </td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Progress({ pct, tone }: { pct: number; tone?: "auto" }) {
  const p = Math.max(0, Math.min(100, pct));
  const color = tone === "auto" ? (p >= 90 ? "bg-red-500" : p >= 70 ? "bg-accent-500" : "bg-brand-500") : "bg-brand-500";
  return <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200"><div className={clsx("h-full rounded-full", color)} style={{ width: `${p}%` }} /></div>;
}

export function Alert({ tone = "info", children }: { tone?: "info" | "warn" | "error" | "ok"; children: ReactNode }) {
  const c = { info: "border-sky-200 bg-sky-50 text-sky-900", warn: "border-amber-200 bg-amber-50 text-amber-900", error: "border-red-200 bg-red-50 text-red-800", ok: "border-brand-200 bg-brand-50 text-brand-900" }[tone];
  return <div className={clsx("rounded-lg border px-3 py-2 text-sm", c)}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) { return <p className="py-8 text-center text-sm text-slate-500">{children}</p>; }

export function LinkButton({ href, children, variant = "primary", small }: { href: string; children: ReactNode; variant?: "primary" | "ghost" | "accent"; small?: boolean }) {
  return <Link href={href} className={clsx(variant === "primary" ? "btn-primary" : variant === "accent" ? "btn-accent" : "btn-ghost", small && "btn-sm")}>{children}</Link>;
}

export function Grid({ cols = 3, children, className }: { cols?: 1 | 2 | 3 | 4 | 5; children: ReactNode; className?: string }) {
  const c = { 1: "", 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4", 5: "sm:grid-cols-2 lg:grid-cols-5" }[cols];
  return <div className={clsx("grid grid-cols-1 gap-4", c, className)}>{children}</div>;
}

export function KV({ items }: { items: [string, ReactNode][] }) {
  return <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">{items.map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b border-slate-100 py-1 text-sm"><dt className="text-slate-500">{k}</dt><dd className="text-end font-medium">{v ?? "—"}</dd></div>)}</dl>;
}
