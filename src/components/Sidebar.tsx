"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import clsx from "clsx";
import { Menu, X, ChevronDown } from "lucide-react";
import { useT } from "./I18nProvider";

export type NavItem = { href: string; label: string; icon: string; badge?: number };
export type NavSection = { title: string; items: NavItem[] };

const ICONS: Record<string, string> = {
  dashboard: "▦", bell: "🔔", insights: "✦", suppliers: "🚚", purchases: "🧾", reception: "📥", lots: "🏷", warehouse: "🏭", crates: "▣", scan: "⌗", inventory: "📦",
  processing: "⚙", packaging: "🎁", customers: "👥", sales: "💰", market: "📈", finance: "🏦", reports: "📄", products: "🍊", settings: "⚙", users: "👤", assistant: "💬", tenants: "🏢", plans: "🏷", payments: "💳", stats: "📊", support: "🛟",
};

export function Sidebar({ sections, brand, sub }: { sections: NavSection[]; brand: string; sub?: string }) {
  const t = useT();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const active = (href: string) => (href === "/app" || href === "/admin" ? path === href : path === href || path.startsWith(href + "/"));
  const nav = (
    <nav className="flex-1 overflow-y-auto px-2 pb-4">
      {sections.map((s) => (
        <div key={s.title} className="mt-3">
          <button onClick={() => setCollapsed((c) => ({ ...c, [s.title]: !c[s.title] }))} className="flex w-full items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-brand-200 hover:text-white">
            {t(s.title)}<ChevronDown size={14} className={clsx("transition", collapsed[s.title] && "-rotate-90")} />
          </button>
          {!collapsed[s.title] && s.items.map((i) => (
            <Link key={i.href} href={i.href} onClick={() => setOpen(false)} className={clsx("mt-0.5 flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition", active(i.href) ? "bg-white/15 font-semibold text-white" : "text-brand-100 hover:bg-white/10 hover:text-white")}>
              <span className="w-5 text-center text-base leading-none" aria-hidden>{ICONS[i.icon] ?? "•"}</span>
              <span className="flex-1 truncate">{t(i.label)}</span>
              {!!i.badge && <span className="rounded-full bg-accent-500 px-1.5 text-[11px] font-bold text-white">{i.badge}</span>}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
  const head = (
    <div className="flex items-center gap-2.5 px-4 py-4">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-accent-500 text-lg font-black text-white">S</div>
      <div className="min-w-0 leading-tight"><div className="truncate text-sm font-bold text-white">SmartManager</div><div className="truncate text-[11px] text-brand-200">{sub ?? brand}</div></div>
    </div>
  );
  return (
    <>
      <button aria-label="Menu" onClick={() => setOpen(true)} className="fixed start-3 top-3 z-30 rounded-lg bg-brand-800 p-2 text-white shadow lg:hidden no-print"><Menu size={20} /></button>
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-brand-900 lg:flex">{head}{nav}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden no-print">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 start-0 flex w-72 max-w-[85%] flex-col bg-brand-900">
            <button aria-label="Close" onClick={() => setOpen(false)} className="absolute end-3 top-3 text-white"><X size={20} /></button>
            {head}{nav}
          </aside>
        </div>
      )}
    </>
  );
}
