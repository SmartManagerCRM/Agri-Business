import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, call, getSession } from './client';

const key = (path: string) => `sm:cache:${getSession()?.user.businessId ?? '-'}:${path}`;
const read = (path: string) => { try { const v = localStorage.getItem(key(path)); return v ? JSON.parse(v) : null; } catch { return null; } };
const write = (path: string, v: unknown) => { try { localStorage.setItem(key(path), JSON.stringify(v)); } catch { /* quota */ } };
export const clearCaches = () => { try { Object.keys(localStorage).filter((k) => k.startsWith('sm:cache:')).forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ } };

/** GET with an on-device cache: shows the last known data immediately (and when offline), then refreshes. */
export function useGet<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(path ? read(path) : null);
  const [loading, setLoading] = useState(!!path); const [error, setError] = useState<string | null>(null); const [stale, setStale] = useState(!!(path && read(path)));
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return; const my = ++seq.current; setLoading(true);
    try { const d = await call<T>(path); if (my !== seq.current) return; setData(d); setStale(false); setError(null); write(path, d); }
    catch (e) { if (my !== seq.current) return; setError(e instanceof ApiError ? e.code : 'server_error'); }
    finally { if (my === seq.current) setLoading(false); }
  }, [path]);
  useEffect(() => { setData(path ? read(path) : null); setStale(!!(path && read(path))); void load(); /* eslint-disable-next-line */ }, [path, ...deps]);
  return { data, loading, error, stale, reload: load };
}
