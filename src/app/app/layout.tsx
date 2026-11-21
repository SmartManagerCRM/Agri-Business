import Link from "next/link";
import { eq, sql, and, isNull } from "drizzle-orm";
import { requireSession, can, hasFeature, tenantRun } from "@/lib/auth";
import { Sidebar, type NavSection } from "@/components/Sidebar";
import { LangSwitch } from "@/components/LangSwitch";
import { notifications } from "@/db/schema";
import { MODULE_FEATURE, type Module } from "@/lib/permissions";
import { getT } from "@/lib/i18n/server";
import { logoutAction } from "@/app/actions/auth";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  const t = await getT();
  const unread = await tenantRun(s, async (tx) => (await tx.select({ n: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.tenantId, s.ctx.tenantId), isNull(notifications.readAt))))[0].n);
  const ok = (m: Module) => can(s, `${m}.view`) && (!MODULE_FEATURE[m] || hasFeature(s, MODULE_FEATURE[m]!));
  const item = (m: Module, href: string, label: string, icon: string, badge?: number) => (ok(m) ? [{ href, label, icon, badge }] : []);
  const sections: NavSection[] = [
    { title: "Overview", items: [...item("dashboard", "/app", "Dashboard", "dashboard"), ...item("notifications", "/app/notifications", "Notifications", "bell", unread), ...item("analytics", "/app/insights", "Business insights", "insights"), ...item("assistant", "/app/assistant", "AI assistant", "assistant")] },
    { title: "Procurement", items: [...item("suppliers", "/app/data/suppliers", "Suppliers", "suppliers"), ...item("purchases", "/app/purchases", "Purchases", "purchases"), ...item("reception", "/app/reception", "Reception & QC", "reception"), ...item("purchases", "/app/lots", "Purchase lots", "lots")] },
    { title: "Storage", items: [...item("warehouses", "/app/warehouses", "Warehouses & cold rooms", "warehouse"), ...item("crates", "/app/crates", "Plastic crates", "crates"), ...item("crates", "/app/crates/scan", "Scan QR", "scan"), ...item("inventory", "/app/inventory", "Inventory", "inventory")] },
    { title: "Production", items: [...item("processing", "/app/processing", "Sorting & processing", "processing"), ...item("packaging", "/app/packaging", "Packaging", "packaging")] },
    { title: "Sales", items: [...item("customers", "/app/data/customers", "Customers", "customers"), ...item("sales", "/app/sales", "Sales", "sales"), ...item("market", "/app/market", "Market prices", "market")] },
    { title: "Finance & reports", items: [...item("finance", "/app/finance", "Finance", "finance"), ...item("reports", "/app/reports", "Reports", "reports")] },
    { title: "Setup", items: [...item("products", "/app/data/products", "Products", "products"), ...item("products", "/app/catalog", "Catalog settings", "settings"), ...item("settings", "/app/settings", "Company settings", "settings"), ...item("users", "/app/settings/users", "Users & roles", "users")] },
  ].filter((x) => x.items.length);
  return (
    <div className="flex min-h-screen">
      <Sidebar sections={sections} brand={s.tenant?.name ?? ""} sub={s.tenant?.name} />
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center justify-end gap-3 border-b border-[var(--line)] bg-white/90 px-4 py-2 backdrop-blur ps-14 lg:ps-4">
          {s.tenant?.status === "trial" && <span className="me-auto hidden rounded-full bg-amber-100 px-3 py-1 text-xs font-medium text-amber-900 sm:block">{t("Trial ends")} {s.tenant.trialEndsAt?.toISOString().slice(0, 10)}</span>}
          <Link href="/app/notifications" className="relative text-lg" aria-label={t("Notifications")}>🔔{unread > 0 && <span className="absolute -end-2 -top-1 rounded-full bg-accent-500 px-1 text-[10px] font-bold text-white">{unread}</span>}</Link>
          <LangSwitch />
          <span className="hidden text-sm text-slate-600 sm:inline">{s.user.name}</span>
          <form action={logoutAction}><button className="btn-ghost btn-sm">{t("Sign out")}</button></form>
        </header>
        <main className="mx-auto max-w-[1400px] p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
