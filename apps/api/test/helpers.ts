import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { generateKeyPair, signLicense, type LicensePayload } from '@smartmanager/core';
import { createApp } from '../src/app.js';
import type { Db } from '../src/db.js';

export async function setup(opts: { envKey?: boolean } = {}) {
  const pg = new PGlite();
  const mdir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(mdir).filter((x) => x.endsWith('.sql')).sort()) await pg.exec(readFileSync(new URL(f, mdir), 'utf8'));
  const db: Db = {
    query: async (sql, params) => (await pg.query(sql, params as any[])).rows as any[],
    transaction: (fn) => pg.transaction((t) => fn({ query: async (sql, params) => (await t.query(sql, params as any[])).rows as any[] })),
  };
  const keys = await generateKeyPair();
  const clock = { t: Date.UTC(2026, 10, 21, 8) };
  const env = { JWT_SECRET: 'test-secret-test-secret-test-secret', LICENSE_PUBLIC_KEY: opts.envKey === false ? '' : keys.publicKeyRaw, ADMIN_API_KEY: 'admin-key' };
  const app = createApp({ db, env, now: () => clock.t });
  const call = async (method: string, path: string, body?: unknown, token?: string, extra: Record<string, string> = {}) => {
    const r = await app.request(path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: (await r.json()) as any };
  };
  const raw = (path: string, token?: string) => app.request(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  const mkLicense = async (o: Partial<LicensePayload> = {}, register = true) => {
    const id = crypto.randomUUID().slice(0, 8);
    const p: LicensePayload = { v: 1, licenseId: `LIC-${id}`, licenseKey: `SMAB-${id}`, businessId: `biz-${id}`, businessName: `Farm ${id}`,
      type: 'annual', issuedAt: clock.t, activatesFrom: clock.t, expiresAt: clock.t + 365 * 86400000, maxDevices: 2, modules: ['core'], ...o };
    const token = await signLicense(p, keys.privateKeyPkcs8);
    if (register) await call('POST', '/v1/admin/licenses', { token }, undefined, { 'x-admin-key': 'admin-key' });
    return { p, token };
  };
  /** Activate a fresh business and return its owner session. */
  const newBusiness = async (o: Partial<LicensePayload> = {}) => {
    const { p, token } = await mkLicense(o);
    const r = await call('POST', '/v1/activate', { licenseToken: token, username: 'Owner', password: 'correct-horse', installId: `dev-${p.licenseId}-1` });
    return { p, token, res: r, access: r.body.accessToken as string, refresh: r.body.refreshToken as string };
  };
  return { pg, db, call, raw, keys, clock, env, mkLicense, newBusiness };
}
export const uuid = () => crypto.randomUUID();

/** Create an employee of `role` in business `b` and return an authenticated session for them. */
export async function employee(S: Awaited<ReturnType<typeof setup>>, b: { p: { businessId: string }; access: string }, role: string) {
  const username = `${role}-${uuid().slice(0, 6)}`;
  const e = await S.call('POST', '/v1/employees', { username, password: 'employee-pw-1', role }, b.access);
  if (e.status !== 201) throw new Error('employee create failed ' + JSON.stringify(e.body));
  const l = await S.call('POST', '/v1/login', { businessId: b.p.businessId, username, password: 'employee-pw-1', installId: `dev-${username}` });
  if (l.status !== 200) throw new Error('employee login failed ' + JSON.stringify(l.body));
  return l.body.accessToken as string;
}
