import { describe, it, expect, beforeEach, vi } from 'vitest';

// Browser-like storage for the node test environment
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() }; };
const def = (k: string, v: unknown) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
def('localStorage', mem()); def('sessionStorage', mem()); def('navigator', { onLine: true }); def('window', { addEventListener() {} }); def('document', { addEventListener() {}, visibilityState: 'visible' });

let behaviour: (path: string, init: any) => Promise<any> = async () => ({ results: [] });
vi.mock('../src/api/client', () => {
  class ApiError extends Error { constructor(public code: string, public status: number, message?: string) { super(message ?? code); } }
  return { ApiError, call: (p: string, i: any) => behaviour(p, i), getSession: () => ({ user: { businessId: 'b' } }) };
});
vi.mock('../src/lib/secure', () => ({ installId: async () => 'install-1', secure: {} }));

const { submitOp, flushNow, getStore, getSyncState, __resetStoreForTests, retryOp } = await import('../src/sync/engine');
const { ApiError } = await import('../src/api/client') as any;
const ok = (ops: any[]) => ({ results: ops.map((o) => ({ opId: o.opId, status: 'confirmed', id: 'x' })) });

beforeEach(() => { (globalThis as any).localStorage.clear(); __resetStoreForTests(); });

describe('sync engine: a write must never silently hang', () => {
  it('confirms when the server accepts', async () => {
    behaviour = async (_p, i) => ok(JSON.parse(i.body).ops);
    const o = await submitOp('crud.create', { entity: 'suppliers', data: { id: 'a'.repeat(8), name: 'S' } });
    expect(o.state).toBe('confirmed'); expect(getSyncState().counts.pending).toBe(0); expect(getSyncState().lastError).toBeNull();
  });
  it('server error (HTTP 500): stays pending, tells you WHY, and "Sync now" retries immediately despite back-off', async () => {
    let calls = 0; behaviour = async (_p, i) => { calls++; if (calls <= 2) throw new ApiError('server_error', 500); return ok(JSON.parse(i.body).ops); };
    const o = await submitOp('crud.create', { entity: 'suppliers', data: { name: 'S' } });
    expect(o).toMatchObject({ state: 'pending' }); expect((o as any).detail).toMatch(/server_error \(HTTP 500\)/); expect(getSyncState().lastError).toMatch(/HTTP 500/);
    await flushNow();                                       // normal pass respects back-off: nothing sent
    expect(calls).toBe(1);
    await flushNow(true);                                   // forced pass ignores back-off (second failure)
    expect(calls).toBe(2);
    await flushNow(true); expect(calls).toBe(3);
    expect(getSyncState().counts).toMatchObject({ pending: 0, confirmed: 1 }); expect(getSyncState().lastError).toBeNull();
  });
  it('server refuses with a 4xx: marked failed with the reason, never retried forever', async () => {
    let calls = 0; behaviour = async () => { calls++; throw new ApiError('invalid_batch', 400, 'bad batch'); };
    const o = await submitOp('crud.create', { entity: 'suppliers', data: {} });
    expect(o).toMatchObject({ state: 'failed', code: 'invalid_batch' }); await flushNow(true); expect(calls).toBe(1);
    expect(getSyncState().counts).toMatchObject({ failed: 1, pending: 0 });
  });
  it('no network: stays saved on the device and goes through once the network is back', async () => {
    behaviour = async () => { throw new ApiError('network', 0); };
    const o = await submitOp('crud.create', { entity: 'customers', data: { name: 'C' } });
    expect(o).toMatchObject({ state: 'pending' }); expect(getSyncState().online).toBe(false); expect(getSyncState().counts.pending).toBe(1);
    behaviour = async (_p, i) => ok(JSON.parse(i.body).ops); await flushNow(true);
    expect(getSyncState().counts).toMatchObject({ pending: 0, confirmed: 1 });
  });
  it('expired session (401/403) is retried, not treated as a rejection', async () => {
    behaviour = async () => { throw new ApiError('unauthorized', 401); };
    expect((await submitOp('k', {})).state).toBe('pending'); expect(getSyncState().counts).toMatchObject({ pending: 1, failed: 0 });
  });
  it('concurrent first use shares ONE store (no duplicate connections)', async () => {
    const all = await Promise.all([getStore(), getStore(), getStore(), getStore()]); expect(new Set(all).size).toBe(1);
  });
  it('preserves order and does not duplicate when retried', async () => {
    const seen: string[] = []; behaviour = async (_p, i) => { const ops = JSON.parse(i.body).ops; seen.push(...ops.map((o: any) => o.payload.n)); return ok(ops); };
    behaviour = async () => { throw new ApiError('network', 0); };
    await submitOp('k', { n: 1 }); await submitOp('k', { n: 2 }); await submitOp('k', { n: 3 });
    behaviour = async (_p, i) => { const ops = JSON.parse(i.body).ops; seen.push(...ops.map((o: any) => o.payload.n)); return ok(ops); };
    await flushNow(true); await flushNow(true); expect(seen).toEqual([1, 2, 3]);
  });
  it('a failed operation can be retried by the user', async () => {
    behaviour = async (_p, i) => ({ results: JSON.parse(i.body).ops.map((o: any) => ({ opId: o.opId, status: 'conflict', code: 'insufficient_stock', message: 'x' })) });
    await submitOp('stock.withdraw', {}); const s = await getStore(); const [row] = await s.list('failed'); expect(row).toBeTruthy();
    behaviour = async (_p, i) => ok(JSON.parse(i.body).ops); await retryOp(row.op.opId); expect(getSyncState().counts).toMatchObject({ failed: 0, confirmed: 1 });
  });
});
