import { describe, it, expect } from 'vitest';
import { generateKeyPair } from '@smartmanager/core';
import { seal, open } from '../src/vault.js';
import { issue, replace, check, makeLicenseKey, publish } from '../src/generator.js';

const NOW = Date.UTC(2026, 10, 21);
describe('vault', () => {
  it('round-trips and never contains the plaintext key', async () => {
    const kp = await generateKeyPair(); const v = seal(kp.privateKeyPkcs8, kp.publicKeyRaw, 'a-long-passphrase!');
    expect(JSON.stringify(v)).not.toContain(kp.privateKeyPkcs8);
    expect(open(v, 'a-long-passphrase!')).toBe(kp.privateKeyPkcs8);
  });
  it('rejects wrong passphrase, tampering and weak passphrases', async () => {
    const kp = await generateKeyPair(); const v = seal(kp.privateKeyPkcs8, kp.publicKeyRaw, 'a-long-passphrase!');
    expect(() => open(v, 'wrong-passphrase-x')).toThrow(/wrong passphrase/);
    expect(() => open({ ...v, data: Buffer.from('xxxx').toString('base64') }, 'a-long-passphrase!')).toThrow();
    expect(() => seal('k', 'p', 'short')).toThrow();
  }, 30_000);
});
describe('issuing', () => {
  it('issues each license type with correct expiry, verifiable with the public key only', async () => {
    const kp = await generateKeyPair();
    const life = await issue({ businessName: 'A', type: 'lifetime', maxDevices: 1 }, kp.privateKeyPkcs8, NOW);
    expect(life.expiresAt).toBeNull();
    const yr = await issue({ businessName: 'A', type: 'annual', maxDevices: 3 }, kp.privateKeyPkcs8, NOW);
    expect(yr.expiresAt).toBe(NOW + 365 * 86400000);
    const six = await issue({ businessName: 'A', type: 'six_months', maxDevices: 3 }, kp.privateKeyPkcs8, NOW);
    expect(six.expiresAt).toBe(NOW + 183 * 86400000);
    const cu = await issue({ businessName: 'A', type: 'custom', customDays: 45, maxDevices: 3 }, kp.privateKeyPkcs8, NOW);
    expect(cu.expiresAt).toBe(NOW + 45 * 86400000);
    for (const r of [life, yr, six, cu]) expect((await check(r.token, kp.publicKeyRaw, NOW + 1)).ok).toBe(true);
    expect((await check(yr.token, kp.publicKeyRaw, NOW + 400 * 86400000))).toEqual({ ok: false, reason: 'expired' });
  });
  it('validates input', async () => {
    const kp = await generateKeyPair();
    await expect(issue({ businessName: '  ', type: 'annual', maxDevices: 1 }, kp.privateKeyPkcs8)).rejects.toThrow();
    await expect(issue({ businessName: 'A', type: 'custom', maxDevices: 1 }, kp.privateKeyPkcs8)).rejects.toThrow(/customDays/);
    await expect(issue({ businessName: 'A', type: 'annual', maxDevices: 0 }, kp.privateKeyPkcs8)).rejects.toThrow();
    await expect(issue({ businessName: 'A', type: 'annual', maxDevices: 1, modules: ['bogus'] }, kp.privateKeyPkcs8)).rejects.toThrow(/module/);
  });
  it('keys are unique and use the unambiguous alphabet', () => {
    const s = new Set(Array.from({ length: 500 }, makeLicenseKey)); expect(s.size).toBe(500);
    for (const k of s) expect(k).toMatch(/^SMAB(-[2-9A-HJKMNP-Z]{4}){4}$/);
  });
  it('transfer keeps the business and remaining term, retires the old license', async () => {
    const kp = await generateKeyPair();
    const old = await issue({ businessName: 'A', type: 'annual', maxDevices: 2 }, kp.privateKeyPkcs8, NOW);
    const { old: o, fresh } = await replace(old, { maxDevices: 5 }, kp.privateKeyPkcs8, NOW + 100 * 86400000);
    expect(o.status).toBe('transferred'); expect(o.replacedBy).toBe(fresh.licenseId);
    expect(fresh.businessId).toBe(old.businessId); expect(fresh.maxDevices).toBe(5);
    expect(fresh.expiresAt! - (NOW + 100 * 86400000)).toBe(265 * 86400000);
  });
  it('publish surfaces API errors', async () => {
    const f = (async () => new Response('no', { status: 401 })) as unknown as typeof fetch;
    await expect(publish('https://x', 'k', 't', f)).rejects.toThrow(/401/);
  });
});
