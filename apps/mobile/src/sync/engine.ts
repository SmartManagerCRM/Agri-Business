import { Capacitor } from '@capacitor/core';
import type { OpResult, SyncStatus } from '@smartmanager/core';
import { call } from '../api/client';
import { installId } from '../lib/secure';
import { LocalStorageOutbox } from './localStore';
import { enqueue, flush, type OutboxStore } from './outbox';

let store: OutboxStore | null = null;
export async function getStore(): Promise<OutboxStore> {
  if (store) return store;
  if (Capacitor.isNativePlatform()) { const { openOutbox } = await import('./sqliteStore'); store = await openOutbox(); } else store = new LocalStorageOutbox();
  return store;
}

export interface SyncState { counts: Record<SyncStatus, number>; lastSync: number | null; flushing: boolean; online: boolean }
let state: SyncState = { counts: { local: 0, pending: 0, confirmed: 0, failed: 0 }, lastSync: Number(safeGet('sm:lastSync')) || null, flushing: false, online: typeof navigator === 'undefined' ? true : navigator.onLine };
const subs = new Set<() => void>();
function safeGet(k: string) { try { return localStorage.getItem(k); } catch { return null; } }
export const getSyncState = () => state;
export const subscribeSync = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const emit = (p: Partial<SyncState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export async function refreshCounts() { emit({ counts: await (await getStore()).counts() }); }

export type Outcome =
  | { state: 'confirmed'; result: any }
  | { state: 'pending' }                                  // saved on this device, waiting for the server
  | { state: 'failed'; code: string; message: string; conflict: boolean };

/** Flush the outbox. Safe to call at any time; concurrent calls are collapsed. */
let inflight: Promise<void> | null = null;
export function flushNow(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    emit({ flushing: true });
    try {
      const s = await getStore();
      for (let i = 0; i < 20; i++) {                                     // drain in batches of 50
        const r = await flush(s, async (ops) => (await call<{ results: OpResult[] }>('/v1/sync/push', { method: 'POST', body: JSON.stringify({ ops }) })).results);
        if (r.transportError || r.sent === 0) { emit({ online: !r.transportError }); break; }
        emit({ online: true, lastSync: Date.now() }); try { localStorage.setItem('sm:lastSync', String(Date.now())); } catch { /* ignore */ }
        if (r.sent < 50) break;
      }
    } finally { await refreshCounts(); emit({ flushing: false }); inflight = null; }
  })();
  return inflight;
}

/**
 * Every business write goes through here: saved on the device FIRST, then sent. The caller learns exactly what happened:
 * confirmed by the server, still waiting (offline), or failed with a business reason. Nothing is "committed" until the server confirms.
 */
export async function submitOp(kind: string, payload: Record<string, unknown>): Promise<Outcome> {
  const s = await getStore(); const opId = await enqueue(s, await installId(), kind, payload);
  await refreshCounts(); await flushNow();
  const row = await s.get(opId);
  if (row?.status === 'confirmed') return { state: 'confirmed', result: row.result };
  if (row?.status === 'failed') { const r: any = row.result ?? {}; return { state: 'failed', code: r.code ?? 'server_error', message: r.message ?? row.lastError ?? '', conflict: r.status === 'conflict' }; }
  return { state: 'pending' };
}
export async function discardOp(opId: string) { await (await getStore()).remove(opId); await refreshCounts(); }
export async function retryOp(opId: string) { const s = await getStore(); const r = await s.get(opId); if (r) { await s.update(opId, { status: 'pending', attempts: 0, nextAttemptAt: 0 }); await refreshCounts(); await flushNow(); } }

let timer: ReturnType<typeof setInterval> | null = null;
export function startAutoSync() {
  if (timer) return;
  const kick = () => { emit({ online: navigator.onLine }); void flushNow().catch(() => {}); };
  window.addEventListener('online', kick); window.addEventListener('offline', () => emit({ online: false }));
  timer = setInterval(kick, 20_000); kick();
}
