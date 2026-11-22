import { randomBytes, randomUUID } from 'node:crypto';
import { signLicense, verifyLicense, type LicensePayload, type LicenseType } from '@smartmanager/core';

const DAY = 86_400_000;
export interface NewLicense {
  businessName: string; businessId?: string; type: LicenseType; customDays?: number;
  maxDevices: number; modules?: string[]; activatesFrom?: number;
}
export interface IssuedRecord { licenseId: string; licenseKey: string; businessId: string; businessName: string; type: LicenseType;
  issuedAt: number; expiresAt: number | null; maxDevices: number; modules: string[]; token: string;
  status: 'issued' | 'revoked' | 'transferred'; note?: string; replacedBy?: string }

export const ALL_MODULES = ['core', 'purchasing', 'storage', 'inventory', 'processing', 'packaging', 'market', 'sales', 'finance', 'reports', 'assistant'];
const B32 = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // no 0/O/1/I/L

export function makeLicenseKey(): string {
  const bytes = randomBytes(16); let s = '';
  for (const b of bytes) s += B32[b % B32.length];
  return `SMAB-${s.match(/.{4}/g)!.join('-')}`;
}
export function durationMs(type: LicenseType, customDays?: number): number | null {
  if (type === 'lifetime') return null;
  if (type === 'annual') return 365 * DAY;
  if (type === 'six_months') return 183 * DAY;
  if (!customDays || !Number.isInteger(customDays) || customDays < 1 || customDays > 36500) throw new Error('custom licenses need customDays between 1 and 36500');
  return customDays * DAY;
}
export async function issue(input: NewLicense, privateKeyPkcs8: string, now = Date.now()): Promise<IssuedRecord> {
  if (!input.businessName.trim()) throw new Error('business name required');
  if (!Number.isInteger(input.maxDevices) || input.maxDevices < 1 || input.maxDevices > 1000) throw new Error('maxDevices must be 1..1000');
  const modules = input.modules?.length ? input.modules : ['core'];
  for (const m of modules) if (!ALL_MODULES.includes(m)) throw new Error(`unknown module: ${m}`);
  const activatesFrom = input.activatesFrom ?? now;
  const d = durationMs(input.type, input.customDays);
  const p: LicensePayload = { v: 1, licenseId: `LIC-${randomUUID()}`, licenseKey: makeLicenseKey(), businessId: input.businessId ?? randomUUID(),
    businessName: input.businessName.trim(), type: input.type, issuedAt: now, activatesFrom, expiresAt: d === null ? null : activatesFrom + d,
    maxDevices: input.maxDevices, modules: [...new Set(modules)] };
  return { licenseId: p.licenseId, licenseKey: p.licenseKey, businessId: p.businessId, businessName: p.businessName, type: p.type,
    issuedAt: now, expiresAt: p.expiresAt, maxDevices: p.maxDevices, modules: p.modules, token: await signLicense(p, privateKeyPkcs8), status: 'issued' };
}
/** Transfer = issue a replacement for the SAME business (new key/devices), mark the old one transferred. */
export async function replace(old: IssuedRecord, changes: Partial<NewLicense>, priv: string, now = Date.now()) {
  const remaining = old.expiresAt === null ? null : Math.max(1, Math.ceil((old.expiresAt - now) / DAY));
  const fresh = await issue({ businessName: changes.businessName ?? old.businessName, businessId: old.businessId,
    type: old.expiresAt === null ? 'lifetime' : 'custom', customDays: remaining ?? undefined,
    maxDevices: changes.maxDevices ?? old.maxDevices, modules: changes.modules ?? old.modules }, priv, now);
  return { old: { ...old, status: 'transferred' as const, replacedBy: fresh.licenseId }, fresh };
}
export const check = (token: string, publicKey: string, now = Date.now()) => verifyLicense(token, publicKey, now);

/** Talks to the SmartManager API with the platform admin key (kept in env, never in the Worker bundle). */
export async function publish(apiUrl: string, adminKey: string, token: string, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/v1/admin/licenses`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': adminKey }, body: JSON.stringify({ token }) });
  if (!r.ok) throw new Error(`API rejected license: ${r.status} ${await r.text()}`);
}
export async function revokeRemote(apiUrl: string, adminKey: string, licenseId: string, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/v1/admin/licenses/${encodeURIComponent(licenseId)}/revoke`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': adminKey }, body: '{}' });
  if (!r.ok) throw new Error(`API revoke failed: ${r.status}`);
}

/** One-time: tell the server which PUBLIC key verifies your licenses. */
export async function publishKey(apiUrl: string, adminKey: string, publicKey: string, replace = false, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/v1/admin/license-key`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': adminKey }, body: JSON.stringify({ publicKey, replace }) });
  if (!r.ok) throw new Error(`API rejected key: ${r.status} ${await r.text()}`);
}
