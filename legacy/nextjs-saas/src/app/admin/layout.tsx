import { requireSuperAdmin } from "@/lib/auth";
import { Sidebar, type NavSection } from "@/components/Sidebar";
import { LangSwitch } from "@/components/LangSwitch";
import { logoutAction } from "@/app/actions/auth";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSuperAdmin(); const t = await getT();
  const sections: NavSection[] = [
    { title: "Platform", items: [{ href: "/admin", label: "Overview", icon: "dashboard" }, { href: "/admin/tenants", label: "Subscribers", icon: "tenants" }, { href: "/admin/plans", label: "Subscription plans", icon: "plans" }, { href: "/admin/payments", label: "Subscription payments", icon: "payments" }, { href: "/admin/stats", label: "Usage statistics", icon: "stats" }] },
    { title: "Operations", items: [{ href: "/admin/support", label: "Support", icon: "support" }, { href: "/admin/settings", label: "Platform configuration", icon: "settings" }] },
  ];
  return (
    <div className="flex min-h-screen">
      <Sidebar sections={sections} brand="Super Admin" sub="Platform administration" />
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-20 flex items-center justify-end gap-3 border-b border-[var(--line)] bg-white/90 px-4 py-2 ps-14 backdrop-blur lg:ps-4"><span className="me-auto rounded-full bg-orange-100 px-3 py-1 text-xs font-semibold text-orange-800">{t("SUPER ADMIN")}</span><LangSwitch /><span className="hidden text-sm sm:inline">{s.user.name}</span><form action={logoutAction}><button className="btn-ghost btn-sm">{t("Sign out")}</button></form></header>
        <main className="mx-auto max-w-[1300px] p-4 sm:p-6">{children}</main>
      </div>
    </div>
  );
}
