/** Local dev/e2e server: real API code on an in-process Postgres (PGlite). `npx tsx dev/local.ts` */
import { serve } from '@hono/node-server';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { generateKeyPair, signLicense } from '@smartmanager/core';
import { createApp } from '../src/app.js';

const pg = new PGlite();
{ const d = new URL('../migrations/', import.meta.url); for (const f of readdirSync(d).filter((x) => x.endsWith('.sql')).sort()) await pg.exec(readFileSync(new URL(f, d), 'utf8')); }
const db = { query: async (s: string, p?: unknown[]) => (await pg.query(s, p as any[])).rows as any[],
  transaction: <T,>(fn: (t: any) => Promise<T>) => pg.transaction((t) => fn({ query: async (s: string, p?: unknown[]) => (await t.query(s, p as any[])).rows })) };
const keys = await generateKeyPair();
const env = { JWT_SECRET: 'dev-secret-dev-secret-dev-secret-1', LICENSE_PUBLIC_KEY: process.env.NO_ENV_KEY ? '' : keys.publicKeyRaw, ADMIN_API_KEY: 'dev-admin' };
const app = createApp({ db: db as any, env });
const now = Date.now();
const p = { v: 1 as const, licenseId: 'LIC-DEV', licenseKey: 'SMAB-DEV', businessId: 'biz-dev', businessName: 'Ferme El Baraka', type: 'annual' as const, issuedAt: now, activatesFrom: now, expiresAt: now + 365 * 864e5, maxDevices: 3, modules: ['core'] };
const token = await signLicense(p, keys.privateKeyPkcs8);
if (!process.env.NO_ENV_KEY) await app.request('/v1/admin/licenses', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': 'dev-admin' }, body: JSON.stringify({ token }) });
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port });
console.log(`DEV API http://localhost:${port}\nACTIVATION_TOKEN=${token}`);
