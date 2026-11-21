import { describe, it, expect } from 'vitest';
import {
  allocate, costPerKg, kgToGrams, toMillimes, acquisitionTotal, lotCostPerKg, netAcquired, simulate,
  Ledger, InsufficientStockError, DuplicateTransactionError, planProcessing, formatLotNumber, parseLotNumber,
  generateKeyPair, signLicense, verifyLicense, onlineCheckState, type LicensePayload, convert, backoffMs,
} from '../src/index.js';

describe('units & lots', () => {
  it('allocates exactly (no lost millimes)', () => {
    const parts = allocate(1000, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b)).toBe(1000);
    expect(allocate(100_001, [1000, 650, 250]).reduce((a, b) => a + b)).toBe(100_001);
  });
  it('lot numbers', () => {
    expect(formatLotNumber(2026, 1)).toBe('LOT-2026-000001');
    expect(parseLotNumber('LOT-2026-000123')).toEqual({ year: 2026, seq: 123 });
    expect(parseLotNumber('LOT-26-1')).toBeNull();
  });
  it('rejects bad conversion rates', () => { expect(() => convert(1000, 0)).toThrow(); expect(convert(1000, 3.1)).toBe(3100); });
});

describe('costing', () => {
  const p = { grossQty: kgToGrams(1000), unitPricePerKg: toMillimes(1.2), transport: toMillimes(150),
    loading: toMillimes(40), unloading: toMillimes(40), commission: toMillimes(20), other: 0 };
  it('computes landed cost on accepted quantity', () => {
    expect(acquisitionTotal(p)).toBe(toMillimes(1450));
    const accepted = netAcquired({ received: kgToGrams(1000), accepted: kgToGrams(950), rejected: kgToGrams(30), damaged: kgToGrams(20) });
    expect(lotCostPerKg(p, accepted)).toBe(1526); // 1450/950 = 1.526315… TND
  });
  it('rejects inconsistent reception', () => {
    expect(() => netAcquired({ received: 100, accepted: 90, rejected: 5, damaged: 4 })).toThrow();
  });
  it('matches the spec simulator example (1.70 cost, 2.10 market → 0.40)', () => {
    const r = simulate({ purchasePerKg: 1200, acquisitionPerKg: 250, storagePerKg: 100, processingPerKg: 0,
      packagingPerKg: 150, marketPricePerKg: 2100 });
    expect(r.totalCostPerKg).toBe(1700); expect(r.marginPerKg).toBe(400); expect(r.minProfitablePrice).toBe(1700);
    expect(r.kind).toBe('forecast');
  });
  it('expected loss raises the break-even price', () => {
    const r = simulate({ purchasePerKg: 1700, acquisitionPerKg: 0, storagePerKg: 0, processingPerKg: 0, packagingPerKg: 0,
      marketPricePerKg: 2000, expectedLossPct: 10 });
    expect(r.minProfitablePrice).toBe(1889);
  });
  it('costPerKg of empty qty is 0', () => expect(costPerKg(1000, 0)).toBe(0));
});

const B = (key: string, lot: string, at: number, deadline?: number) =>
  ({ key, lotId: lot, productId: 'orange', grade: 'A', locationId: 'W1', receivedAt: at, deadline });

describe('inventory ledger', () => {
  it('FIFO withdraws oldest first, partial across lots, carries cost', () => {
    const l = new Ledger();
    l.receive('t1', 'RECEPTION', B('a', 'L1', 1), 1000, 1000);
    l.receive('t2', 'RECEPTION', B('b', 'L2', 2), 1000, 2000);
    const out = l.withdraw('t3', 'DISPATCH', 1500, 'FIFO', () => true);
    expect(out).toEqual([{ key: 'a', qty: 1000, cost: 1000 }, { key: 'b', qty: 500, cost: 1000 }]);
    expect(l.totalQty()).toBe(500); expect(l.totalCost()).toBe(1000);
    expect(l.verifyIntegrity().ok).toBe(true);
  });
  it('FEFO withdraws earliest deadline first, not oldest', () => {
    const l = new Ledger();
    l.receive('t1', 'RECEPTION', B('old', 'L1', 1, 900), 100, 100);
    l.receive('t2', 'RECEPTION', B('new', 'L2', 2, 100), 100, 100);
    expect(l.withdraw('t3', 'DISPATCH', 50, 'FEFO', () => true)[0].key).toBe('new');
  });
  it('prevents overselling and leaves the ledger untouched on failure', () => {
    const l = new Ledger(); l.receive('t1', 'RECEPTION', B('a', 'L1', 1), 100, 500);
    expect(() => l.withdraw('t2', 'DISPATCH', 101, 'FIFO', () => true)).toThrow(InsufficientStockError);
    expect(l.totalQty()).toBe(100); expect(l.history.length).toBe(1);
    expect(() => l.remove('t3', 'LOSS', 'a', 101)).toThrow(InsufficientStockError);
  });
  it('is idempotent: replaying a transaction id is refused', () => {
    const l = new Ledger(); l.receive('t1', 'RECEPTION', B('a', 'L1', 1), 100, 500);
    expect(() => l.receive('t1', 'RECEPTION', B('a', 'L1', 1), 100, 500)).toThrow(DuplicateTransactionError);
    expect(l.totalQty()).toBe(100);
  });
  it('draining a bucket leaves zero cost (no residue)', () => {
    const l = new Ledger(); l.receive('t1', 'RECEPTION', B('a', 'L1', 1), 3, 10);
    l.remove('t2', 'DISPATCH', 'a', 1); l.remove('t3', 'DISPATCH', 'a', 1); l.remove('t4', 'DISPATCH', 'a', 1);
    expect(l.totalCost()).toBe(0); expect(l.verifyIntegrity().ok).toBe(true);
  });
  it('processing: 2000kg → 1000/650/250 + 100 loss preserves total cost', () => {
    const r = planProcessing(2_000_000, 2_400_000, [1_000_000, 650_000, 250_000], 100_000);
    expect(r.outputCosts.reduce((a, b) => a + b)).toBe(2_400_000);
    expect(() => planProcessing(2_000_000, 1, [1_000_000], 100_000)).toThrow();
  });
});

describe('licensing', () => {
  const now = Date.UTC(2026, 10, 21);
  const base = (o: Partial<LicensePayload> = {}): LicensePayload => ({ v: 1, licenseId: 'LIC-1', licenseKey: 'SMAB-AAAA',
    businessId: 'biz-1', businessName: 'Demo', type: 'annual', issuedAt: now, activatesFrom: now,
    expiresAt: now + 365 * 86400000, maxDevices: 3, modules: ['core'], ...o });
  it('verifies a valid license and detects tampering', async () => {
    const k = await generateKeyPair();
    const tok = await signLicense(base(), k.privateKeyPkcs8);
    const ok = await verifyLicense(tok, k.publicKeyRaw, now + 1000);
    expect(ok.ok).toBe(true);
    const [body, sig] = tok.split('.');
    const forged = Buffer.from(JSON.stringify({ ...base(), maxDevices: 999 })).toString('base64url');
    expect(await verifyLicense(`${forged}.${sig}`, k.publicKeyRaw, now)).toEqual({ ok: false, reason: 'bad_signature' });
    expect(body).toBeTruthy();
  });
  it('rejects a license signed by another key', async () => {
    const a = await generateKeyPair(), b = await generateKeyPair();
    const tok = await signLicense(base(), a.privateKeyPkcs8);
    expect((await verifyLicense(tok, b.publicKeyRaw, now))).toEqual({ ok: false, reason: 'bad_signature' });
  });
  it('handles expiry, lifetime, not-yet-valid, revoked, malformed', async () => {
    const k = await generateKeyPair();
    const exp = await signLicense(base({ expiresAt: now + 10 }), k.privateKeyPkcs8);
    expect(await verifyLicense(exp, k.publicKeyRaw, now + 20)).toEqual({ ok: false, reason: 'expired' });
    const life = await signLicense(base({ type: 'lifetime', expiresAt: null }), k.privateKeyPkcs8);
    const r = await verifyLicense(life, k.publicKeyRaw, now + 1e12); expect(r.ok && r.expiresInMs).toBeNull();
    const fut = await signLicense(base({ activatesFrom: now + 1000 }), k.privateKeyPkcs8);
    expect(await verifyLicense(fut, k.publicKeyRaw, now)).toEqual({ ok: false, reason: 'not_yet_valid' });
    expect(await verifyLicense(life, k.publicKeyRaw, now, new Set(['LIC-1']))).toEqual({ ok: false, reason: 'revoked' });
    expect(await verifyLicense('garbage', k.publicKeyRaw)).toEqual({ ok: false, reason: 'malformed' });
  });
  it('online validation grace period', () => {
    const d = 86400000;
    expect(onlineCheckState(0, 6 * d)).toBe('fresh'); expect(onlineCheckState(0, 10 * d)).toBe('grace');
    expect(onlineCheckState(0, 30 * d)).toBe('blocked');
  });
});

describe('sync', () => { it('backoff grows and caps', () => {
  expect(backoffMs(1)).toBe(2000); expect(backoffMs(3)).toBe(8000); expect(backoffMs(30)).toBe(900000); }); });
