import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Bell, Cloud, CloudOff, Menu, X } from 'lucide-react';
import { getSession, logout, restore, setOnExpired, type Session } from './api/client';
import { clearCaches, useGet } from './api/data';
import { Wordmark } from './brand/Logo';
import { NavContext } from './lib/hooks';
import { NAV, canDo } from './nav';
import { getSyncState, refreshCounts, startAutoSync, subscribeSync } from './sync/engine';
import { Auth } from './screens/Auth'; import { Dashboard } from './screens/Dashboard'; import { Products } from './screens/Products'; import { Parties } from './screens/Parties';
import { Purchases } from './screens/Purchases'; import { Reception } from './screens/Reception'; import { Inventory } from './screens/Inventory'; import { Crates } from './screens/Crates';
import { ColdRooms, Warehouses } from './screens/Warehouses'; import { Packaging, Processing } from './screens/Production'; import { Market } from './screens/Market'; import { Sales } from './screens/Sales';
import { Finance } from './screens/Finance'; import { Assistant, Notifications, Reports } from './screens/Misc'; import { Employees } from './screens/Employees'; import { SettingsScreen } from './screens/Settings';
import { Spinner } from './ui/kit';

const BOTTOM = ['dashboard', 'reception', 'crates', 'inventory', 'sales', 'purchases', 'finance'];

function SyncBadge({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation(); const st = useSyncExternalStore(subscribeSync, getSyncState); const n = st.counts.pending + st.counts.failed;
  return <button onClick={onClick} aria-label={`${t('sync.title')}: ${st.online ? t('sync.online') : t('sync.offline')}${n ? `, ${n}` : ''}`} className="relative grid size-11 place-items-center rounded-xl active:bg-white/10">{st.online ? <Cloud aria-hidden /> : <CloudOff aria-hidden />}{n > 0 && <span className={`absolute end-1 top-1 grid min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold ${st.counts.failed ? 'bg-danger' : 'bg-gold text-ink'}`}>{n}</span>}</button>;
}
function Shell({ s, onOut }: { s: Session; onOut: () => void }) {
  const { t } = useTranslation(); const role = s.user.role; const allowed = useMemo(() => NAV.filter((n) => canDo(role, n.perm)), [role]);
  const [route, setRoute] = useState(allowed[0]?.id ?? 'settings'); const [arg, setArg] = useState<string | undefined>(); const [drawer, setDrawer] = useState(false);
  const notif = useGet<{ unread: number }>(canDo(role, 'notifications.read') ? '/v1/notifications' : null, [route]);
  useEffect(() => { startAutoSync(); void refreshCounts(); }, []);
  useEffect(() => { if (!drawer) return; const k = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [drawer]);
  const go = (id: string, a?: string) => { setRoute(allowed.some((n) => n.id === id) ? id : 'settings'); setArg(a); setDrawer(false); window.scrollTo?.(0, 0); };
  const body: Record<string, ReactNode> = {
    dashboard: <Dashboard />, products: <Products />, purchases: <Purchases />, suppliers: <Parties kind="suppliers" />, reception: <Reception key={arg} />, inventory: <Inventory />, crates: <Crates />, warehouses: <Warehouses />, coldrooms: <ColdRooms />,
    processing: <Processing />, packaging: <Packaging />, market: <Market />, sales: <Sales />, customers: <Parties kind="customers" />, finance: <Finance />, reports: <Reports />, notifications: <Notifications />, assistant: <Assistant />, employees: <Employees />,
    settings: <SettingsScreen s={getSession() ?? s} onOut={onOut} admin={role === 'owner' || role === 'general_manager'} />,
  };
  const bottom = BOTTOM.filter((id) => allowed.some((n) => n.id === id)).slice(0, 3);
  const unread = notif.data?.unread ?? 0;
  const Item = ({ id, bottom: b = false }: { id: string; bottom?: boolean }) => {
    const n = NAV.find((x) => x.id === id)!; const on = route === id; const I = n.icon;
    return b ? <button onClick={() => go(id)} aria-current={on ? 'page' : undefined} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${on ? 'text-forest' : 'text-muted'}`}><I size={22} aria-hidden /><span>{t(`nav.${id}`)}</span></button>
      : <button onClick={() => go(id)} aria-current={on ? 'page' : undefined} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-start text-[15px] ${on ? 'bg-mint font-semibold text-forest' : 'text-ink'}`}><I size={20} aria-hidden /><span className="flex-1">{t(`nav.${id}`)}</span>{id === 'notifications' && unread > 0 && <span className="rounded-full bg-danger px-2 py-0.5 text-[10px] font-bold text-white">{unread}</span>}</button>;
  };
  return (
    <NavContext.Provider value={{ go, route, arg, role }}>
      <div className="mx-auto flex h-full max-w-3xl flex-col">
        <header className="flex items-center justify-between bg-forest px-2 pb-2 pt-[max(.5rem,env(safe-area-inset-top))] text-white">
          <button onClick={() => setDrawer(true)} aria-label={t('nav.menu')} className="grid size-11 place-items-center rounded-xl active:bg-white/10"><Menu aria-hidden /></button>
          <h1 className="truncate px-2 text-base font-semibold">{t(`nav.${route}`)}</h1>
          <div className="flex">{canDo(role, 'notifications.read') && <button onClick={() => go('notifications')} aria-label={t('nav.notifications')} className="relative grid size-11 place-items-center rounded-xl active:bg-white/10"><Bell aria-hidden />{unread > 0 && <span className="absolute end-1 top-1 grid min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold">{unread}</span>}</button>}<SyncBadge onClick={() => go('settings')} /></div>
        </header>
        <main className="flex-1 overflow-y-auto px-4 py-4">{body[route] ?? body.settings}</main>
        <nav aria-label={t('nav.menu')} className="flex border-t border-fresh/20 bg-white pb-[env(safe-area-inset-bottom)]">{bottom.map((id) => <Item key={id} id={id} bottom />)}<button onClick={() => setDrawer(true)} className="flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-muted"><Menu size={22} aria-hidden /><span>{t('nav.more')}</span></button></nav>
        {drawer && <div className="fixed inset-0 z-20 flex" role="dialog" aria-modal="true" aria-label={t('nav.menu')}>
          <div className="flex w-[82%] max-w-sm flex-col bg-white shadow-2xl"><div className="flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top))]"><Wordmark /><button onClick={() => setDrawer(false)} aria-label={t('common.cancel')} className="grid size-11 place-items-center"><X aria-hidden /></button></div>
            <div className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-4">{allowed.map((n) => <Item key={n.id} id={n.id} />)}</div></div>
          <button className="flex-1 bg-forest/40" onClick={() => setDrawer(false)} aria-label={t('common.cancel')} /></div>}
      </div>
    </NavContext.Provider>
  );
}

export default function App() {
  const [s, setS] = useState<Session | null>(null); const [ready, setReady] = useState(false);
  useEffect(() => { setOnExpired(() => setS(null)); restore().then((x) => { setS(x); setReady(true); }); }, []);
  if (!ready) return <Spinner />;
  if (!s) return <Auth onDone={setS} />;
  return <Shell s={s} onOut={async () => { await logout(); clearCaches(); setS(null); }} />;
}
