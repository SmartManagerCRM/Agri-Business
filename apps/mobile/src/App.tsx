import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LayoutDashboard, Package, ShoppingCart, Truck, ClipboardCheck, Warehouse, Container, Snowflake, Cog, Boxes, LineChart, Receipt, Users, Landmark, FileBarChart, Bell, Bot, UserCog, Settings, Menu, X, LogOut, Construction, type LucideIcon } from 'lucide-react';
import { getSession, logout, restore, setOnExpired, type Session } from './api/client';
import { Wordmark } from './brand/Logo';
import { Auth } from './screens/Auth'; import { Dashboard } from './screens/Dashboard'; import { Products } from './screens/Products';
import { Inventory } from './screens/Inventory'; import { Employees } from './screens/Employees';
import { LangSwitch } from './ui/LangSwitch'; import { Card, Spinner, Button } from './ui/kit';

type Item = { id: string; icon: LucideIcon; built?: boolean };
const NAV: Item[] = [
  { id: 'dashboard', icon: LayoutDashboard, built: true }, { id: 'products', icon: Package, built: true }, { id: 'purchases', icon: ShoppingCart },
  { id: 'suppliers', icon: Truck }, { id: 'reception', icon: ClipboardCheck }, { id: 'inventory', icon: Boxes, built: true }, { id: 'crates', icon: Container },
  { id: 'warehouses', icon: Warehouse }, { id: 'coldrooms', icon: Snowflake }, { id: 'processing', icon: Cog }, { id: 'packaging', icon: Package },
  { id: 'market', icon: LineChart }, { id: 'sales', icon: Receipt }, { id: 'customers', icon: Users }, { id: 'finance', icon: Landmark },
  { id: 'reports', icon: FileBarChart }, { id: 'notifications', icon: Bell }, { id: 'assistant', icon: Bot }, { id: 'employees', icon: UserCog, built: true }, { id: 'settings', icon: Settings, built: true },
];
const BOTTOM = ['dashboard', 'products', 'inventory'];

function Soon() {
  const { t } = useTranslation();
  return <Card className="flex flex-col items-center gap-2 py-10 text-center"><Construction className="text-gold-deep" aria-hidden /><h2 className="font-semibold">{t('soon.title')}</h2><p className="max-w-xs text-sm text-muted">{t('soon.body')}</p></Card>;
}
function SettingsScreen({ s, onOut }: { s: Session; onOut: () => void }) {
  const { t } = useTranslation();
  return <div className="space-y-4"><Card><div className="font-semibold">{s.businessName ?? s.user.businessId}</div><div className="text-sm text-muted">{s.user.username} · {s.user.role}</div></Card>
    <Card className="flex items-center justify-between"><span className="text-sm font-medium">{t('common.language')}</span><LangSwitch /></Card>
    <Button variant="ghost" onClick={onOut} className="flex w-full items-center justify-center gap-2"><LogOut size={18} aria-hidden />{t('common.logout')}</Button></div>;
}

export default function App() {
  const { t } = useTranslation();
  const [s, setS] = useState<Session | null>(null); const [ready, setReady] = useState(false);
  const [route, setRoute] = useState('dashboard'); const [drawer, setDrawer] = useState(false);
  useEffect(() => { setOnExpired(() => setS(null)); restore().then((x) => { setS(x); setReady(true); }); }, []);
  if (!ready) return <Spinner />;
  if (!s) return <Auth onDone={setS} />;
  const out = async () => { await logout(); setS(null); };
  const go = (id: string) => { setRoute(id); setDrawer(false); };
  const body: ReactNode = route === 'dashboard' ? <Dashboard /> : route === 'products' ? <Products /> : route === 'inventory' ? <Inventory /> : route === 'employees' ? <Employees /> : route === 'settings' ? <SettingsScreen s={getSession() ?? s} onOut={out} /> : <Soon />;
  const Nav = ({ it, bottom = false }: { it: Item; bottom?: boolean }) => {
    const on = route === it.id; const I = it.icon;
    return bottom
      ? <button onClick={() => go(it.id)} aria-current={on ? 'page' : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${on ? 'text-forest' : 'text-muted'}`}><I size={22} aria-hidden /><span>{t(`nav.${it.id}`)}</span></button>
      : <button onClick={() => go(it.id)} aria-current={on ? 'page' : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-start text-[15px] ${on ? 'bg-mint font-semibold text-forest' : 'text-ink'}`}><I size={20} aria-hidden /><span className="flex-1">{t(`nav.${it.id}`)}</span>{!it.built && <span className="rounded-full bg-gold/20 px-2 py-0.5 text-[10px] font-semibold text-gold-deep">·</span>}</button>;
  };
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col">
      <header className="flex items-center justify-between bg-forest px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))] text-white">
        <button onClick={() => setDrawer(true)} aria-label={t('nav.menu')} className="grid size-11 place-items-center rounded-xl active:bg-white/10"><Menu aria-hidden /></button>
        <h1 className="text-base font-semibold">{t(`nav.${route}`)}</h1><div className="size-11" />
      </header>
      <main className="flex-1 overflow-y-auto px-4 py-4">{body}</main>
      <nav aria-label={t('nav.menu')} className="flex border-t border-fresh/20 bg-white pb-[env(safe-area-inset-bottom)]">
        {BOTTOM.map((id) => <Nav key={id} it={NAV.find((n) => n.id === id)!} bottom />)}
        <button onClick={() => setDrawer(true)} className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted"><Menu size={22} aria-hidden /><span>{t('nav.more')}</span></button>
      </nav>
      {drawer && (
        <div className="fixed inset-0 z-20 flex" role="dialog" aria-modal="true" aria-label={t('nav.menu')}>
          <div className="flex w-[82%] max-w-sm flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))]"><Wordmark /><button onClick={() => setDrawer(false)} aria-label={t('common.cancel')} className="grid size-11 place-items-center"><X aria-hidden /></button></div>
            <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">{NAV.map((it) => <Nav key={it.id} it={it} />)}</div>
          </div>
          <button className="flex-1 bg-forest/40" onClick={() => setDrawer(false)} aria-label={t('common.cancel')} />
        </div>)}
    </div>
  );
}
