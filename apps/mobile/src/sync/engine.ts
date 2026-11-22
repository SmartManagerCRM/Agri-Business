import { Capacitor } from '@capacitor/core';
import type { OpResult, SyncStatus } from '@smartmanager/core';
import { ApiError, call } from '../api/client';
import { installId } from '../lib/secure';
import { LocalStorageOutbox } from './localStore';
import { enqueue, flush, type OutboxStore } from './outbox';

/**
 * The outbox lives in the WebView's own storage on every platform (the same code the browser tests exercise).
 * Releases up to 1.1.0 used an on-device SQLite plugin for it; operations still sitting there are imported once.
 */
let storePromise: Promise<OutboxStore> | null = null;
export function getStore(): Promise<OutboxStore> {
  if (!storePromise) storePromise = Promise.resolve(new LocalStorageOutbox()).then((s) => { void migrateLegacySqlite(s); return s; });
  return storePromise;
}
export function __resetStoreForTests() { storePromise = null; }

const withTimeout = <T,>(p: Promise<T>, ms: number) => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new Error('timeout')), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
async function migrateLegacySqlite(target: OutboxStore) {
  try {
    if (!Capacitor.isNativePlatform() || localStorage.getItem('sm:sqliteMigrated')) return;
    const tries = Number(localStorage.getItem('sm:sqliteMigrateTries') ?? '0'); if (tries >= 3) return;
    localStorage.setItem('sm:sqliteMigrateTries', String(tries + 1));
    const { openOutbox } = await import('./sqliteStore'); const old = await withTimeout(openOutbox(), 8000);
    let moved = 0;
    for (const r of await withTimeout(old.list(), 8000)) { if (r.status === 'pending' && !(await target.get(r.op.opId))) { await target.insert({ ...r, attempts: 0, nextAttemptAt: 0, lastError: undefined }); moved++; } }
    localStorage.setItem('sm:sqliteMigrated', '1'); if (moved) { await refreshCounts(); void flushNow(true); }
  } catch { /* best effort: tried again at the next launch (max 3 times) */ }
}

export interface SyncState { counts: Record<SyncStatus, number>; lastSync: number | null; flushing: boolean; online: boolean; lastError: string | null; lastAttempt: number | null }
let state: SyncState = { counts: { local: 0, pending: 0, confirmed: 0, failed: 0 }, lastSync: Number(safeGet('sm:lastSync')) || null, flushing: false, online: typeof navigator === 'undefined' ? true : navigator.onLine, lastError: null, lastAttempt: null };
const subs = new Set<() => void>();
function safeGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
export const getSyncState = () => state;
export const subscribeSync = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const emit = (p: Partial<SyncState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export async function refreshCounts() { emit({ counts: await (await getStore()).counts() }); }

export type Outcome =
  | { state: 'confirmed'; result: any }
  | { state: 'pending'; detail?: string }                  // saved on this device, waiting for the server (detail = why it has not gone through yet)
  | { state: 'failed'; code: string; message: string; conflict: boolean };

/**
 * Sends the outbox. Server verdicts are final (confirmed / rejected). Only genuine delivery problems are retried:
 * no network, timeouts, 5xx, 429, and expired sessions. Any other HTTP 4xx means the server understood and refused,
 * so the operations are marked failed (visible, with the reason) instead of being retried forever.
 */
async function transport(ops: Parameters<Parameters<typeof flush>[1]>[0]): Promise<OpResult[]> {
  try { return (await call<{ results: OpResult[] }>('/v1/sync/push', { method: 'POST', body: JSON.stringify({ ops }) })).results; }
  catch (e) {
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && ![401, 403, 408, 429].includes(e.status))
      return ops.map((o) => ({ opId: o.opId, status: 'rejected', code: e.code, message: e.message || e.code }) as OpResult);
    throw e instanceof ApiError ? new Error(e.status === 0 ? e.code : `${e.code} (HTTP ${e.status})`) : e;
  }
}

let inflight: Promise<void> | null = null;
/** `force` ignores retry back-off (the manual "Sync now" button and the app coming back online). */
export function flushNow(force = false): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    emit({ flushing: true, lastAttempt: Date.now() });
    try {
      const s = await getStore();
      if (force) for (const r of await s.list('pending')) await s.update(r.op.opId, { nextAttemptAt: 0 });
      for (let i = 0; i < 20; i++) {
        const r = await flush(s, transport);
        if (r.transportError) { emit({ lastError: r.transportError, online: !/^network$/.test(r.transportError) }); break; }
        if (r.sent === 0) break;
        emit({ online: true, lastError: null, lastSync: Date.now() }); try { localStorage.setItem('sm:lastSync', String(Date.now())); } catch { /* ignore */ }
        if (r.sent < 50) break;
      }
    } catch (e) { emit({ lastError: String((e as Error)?.message ?? e) }); }
    finally { await refreshCounts().catch(() => {}); emit({ flushing: false }); inflight = null; }
  })();
  return inflight;
}

/**
 * Every business write goes through here: saved on the device FIRST, then sent. The caller always gets an honest answer
 * (confirmed / waiting with the reason / failed with the reason) and this function never throws once the data is saved.
 */
export async function submitOp(kind: string, payload: Record<string, unknown>): Promise<Outcome> {
  const s = await getStore(); const opId = await enqueue(s, await installId(), kind, payload);
  try { await refreshCounts(); await flushNow(); } catch { /* reported through state.lastError */ }
  const row = await s.get(opId);
  if (row?.status === 'confirmed') return { state: 'confirmed', result: row.result };
  if (row?.status === 'failed') { const r: any = row.result ?? {}; return { state: 'failed', code: r.code ?? 'server_error', message: r.message ?? row.lastError ?? '', conflict: r.status === 'conflict' }; }
  return { state: 'pending', detail: row?.lastError ?? state.lastError ?? undefined };
}
export async function discardOp(opId: string) { await (await getStore()).remove(opId); await refreshCounts(); }
export async function retryOp(opId: string) { const s = await getStore(); const r = await s.get(opId); if (r) { await s.update(opId, { status: 'pending', attempts: 0, nextAttemptAt: 0, lastError: undefined }); await refreshCounts(); await flushNow(true); } }

let timer: ReturnType<typeof setInterval> | null = null;
export function startAutoSync() {
  if (timer) return;
  const kick = (force = false) => { emit({ online: navigator.onLine }); void flushNow(force).catch(() => {}); };
  window.addEventListener('online', () => kick(true)); window.addEventListener('offline', () => emit({ online: false }));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(true); });
  timer = setInterval(() => kick(), 20_000); kick(true);
}
