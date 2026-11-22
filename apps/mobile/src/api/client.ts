import { secure, installId } from '../lib/secure';

export class ApiError extends Error { constructor(public code: string, public status: number, message?: string) { super(message ?? code); } }
const DEFAULT_BASE = (import.meta.env.VITE_API_URL as string | undefined) ?? '';
const stored = () => { try { return localStorage.getItem('apiUrl') ?? ''; } catch { return ''; } };
/** Server address: user-configured (Advanced) or the build default. Plain http is accepted for localhost only. */
export const apiBase = () => (stored() || DEFAULT_BASE).replace(/\/$/, '');
export function validApiUrl(u: string): boolean {
  try { const x = new URL(u); return x.protocol === 'https:' || (x.protocol === 'http:' && (x.hostname === 'localhost' || x.hostname === '127.0.0.1')); } catch { return false; }
}
export function setApiUrl(u: string) { try { localStorage.setItem('apiUrl', u.trim().replace(/\/$/, '')); } catch { /* ignore */ } }

export interface Session { accessToken: string; user: { id: string; username: string; role: string; businessId: string }; businessName?: string }
let session: Session | null = null; let onExpired: () => void = () => {};
export const getSession = () => session;
export const setOnExpired = (f: () => void) => { onExpired = f; };

async function raw(path: string, init: RequestInit & { token?: string } = {}) {
  if (!apiBase()) throw new ApiError('no_server', 0);
  let res: Response;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 25_000);      // a hung request must never block everything behind it
  try {
    res = await fetch(`${apiBase()}${path}`, { ...init, signal: ctl.signal, headers: { 'content-type': 'application/json', ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) } });
  } catch { throw new ApiError('network', 0); } finally { clearTimeout(timer); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(body?.error?.code ?? 'server_error', res.status, body?.error?.message);
  return body;
}
async function adopt(b: any) {
  session = { accessToken: b.accessToken, user: b.user, businessName: b.businessName };
  await secure.set('refreshToken', b.refreshToken); await secure.set('businessId', b.user.businessId);
  return session;
}
export async function activate(f: { licenseToken: string; username: string; password: string; fullName: string }) {
  return adopt(await raw('/v1/activate', { method: 'POST', body: JSON.stringify({ ...f, installId: await installId(), deviceName: 'Android' }) }));
}
export async function login(f: { businessId: string; username: string; password: string }) {
  return adopt(await raw('/v1/login', { method: 'POST', body: JSON.stringify({ ...f, installId: await installId(), deviceName: 'Android' }) }));
}
export async function restore(): Promise<Session | null> {
  const rt = await secure.get('refreshToken'); if (!rt) return null;
  try { return await adopt(await raw('/v1/refresh', { method: 'POST', body: JSON.stringify({ refreshToken: rt }) })); }
  catch (e) { if (e instanceof ApiError && e.status !== 0) await logout(); return null; }
}
export async function logout() { session = null; await secure.remove('refreshToken'); }

/** Authenticated call; one transparent refresh on 401, then the session is declared expired. */
export async function call<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  if (!session) throw new ApiError('unauthorized', 401);
  try { return await raw(path, { ...init, token: session.accessToken }); }
  catch (e) {
    if (e instanceof ApiError && e.status === 401 && (await restore())) return raw(path, { ...init, token: session!.accessToken });
    if (e instanceof ApiError && (e.status === 401 || (e.status === 403 && /revoked|expired/.test(e.code)))) { await logout(); onExpired(); }
    throw e;
  }
}

/** Authenticated GET that returns the raw text (CSV exports). */
export async function callText(path: string): Promise<string> {
  const go = async () => { if (!session) throw new ApiError('unauthorized', 401); const r = await fetch(`${apiBase()}${path}`, { headers: { authorization: `Bearer ${session.accessToken}` } }); if (!r.ok) { const j = await r.json().catch(() => ({})); throw new ApiError(j?.error?.code ?? 'server_error', r.status); } return r.text(); };
  try { return await go(); } catch (e) { if (e instanceof ApiError && e.status === 401 && (await restore())) return go(); throw e; }
}
