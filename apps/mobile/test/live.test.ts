// Opt-in: LIVE_API=https://… LIVE_BIZ=… LIVE_USER=… LIVE_PASS=… npx vitest run test/live.test.ts
import { describe, it, expect } from 'vitest';
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() }; };
const def = (k: string, v: unknown) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
def('localStorage', mem()); def('sessionStorage', mem()); def('navigator', { onLine: true }); def('window', { addEventListener() {} }); def('document', { addEventListener() {}, visibilityState: 'visible' });
const live = process.env.LIVE_API;
describe.skipIf(!live)('live server, real client code', () => {
  it('logs in, adds a supplier and a purchase through the outbox, and both are confirmed by the server', async () => {
    localStorage.setItem('apiUrl', live!);
    const { login, call } = await import('../src/api/client'); const { submitOp, getSyncState } = await import('../src/sync/engine');
    await login({ businessId: process.env.LIVE_BIZ!, username: process.env.LIVE_USER!, password: process.env.LIVE_PASS! });
    const t0 = Date.now();
    const sup = await submitOp('crud.create', { entity: 'suppliers', data: { id: crypto.randomUUID(), name: 'Live Test Supplier' } });
    expect(sup).toMatchObject({ state: 'confirmed' });
    const prod = await submitOp('crud.create', { entity: 'products', data: { id: crypto.randomUUID(), name: 'Live Test Orange', sku: 'LIVE-' + Date.now() } });
    expect(prod).toMatchObject({ state: 'confirmed' });
    const productId = (await call<any[]>('/v1/products')).find((p) => p.name === 'Live Test Orange').id;
    const pur = await submitOp('purchase.create', { lotId: crypto.randomUUID(), productId, grossQtyG: 100_000, unitPriceMillimes: 1200, currency: 'TND', fxRate: 1, purchasedAt: Date.now() });
    expect(pur).toMatchObject({ state: 'confirmed' }); expect((pur as any).result.lotNumber).toMatch(/^LOT-\d{4}-\d{6}$/);
    expect(getSyncState().counts.pending).toBe(0); expect(getSyncState().lastError).toBeNull();
    expect((await call<any[]>('/v1/suppliers')).map((s) => s.name)).toContain('Live Test Supplier');
    console.log(`live round trips OK in ${Date.now() - t0} ms; lot ${(pur as any).result.lotNumber}`);
  }, 60_000);
});
