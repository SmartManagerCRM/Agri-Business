import { createContext, useCallback, useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Lang } from '../i18n';
import { useGet } from '../api/data';
import { submitOp, type Outcome } from '../sync/engine';

export const useLang = () => useTranslation().i18n.language as Lang;
export const NavContext = createContext<{ go: (id: string, arg?: string) => void; route: string; arg?: string; role: string }>({ go: () => {}, route: 'dashboard', role: 'owner' });
export const useNav = () => useContext(NavContext);

/** Run a write through the on-device outbox and expose its honest outcome. */
export function useOp() {
  const [outcome, setOutcome] = useState<Outcome | null>(null); const [busy, setBusy] = useState(false);
  const run = useCallback(async (kind: string, payload: Record<string, unknown>) => {
    setBusy(true); setOutcome(null);
    try { const o = await submitOp(kind, payload); setOutcome(o); return o; }
    finally { setBusy(false); }
  }, []);
  return { run, outcome, busy, reset: () => setOutcome(null) };
}

/** Lookup lists as select options. */
export function useOptions(path: string, label: (r: any) => string, value: (r: any) => string = (r) => r.id) {
  const { data, reload } = useGet<any[]>(path); const rows = data ?? [];
  return { rows, reload, options: rows.map((r) => ({ value: value(r), label: label(r) })) };
}
export const useTr = () => { const { t } = useTranslation(); return t; };
