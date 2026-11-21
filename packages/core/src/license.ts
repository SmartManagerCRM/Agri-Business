/**
 * Digital licenses: Ed25519 signatures over canonical JSON.
 * PRIVATE key exists only in the license generator. Apps and the Worker hold the PUBLIC key.
 * Format: base64url(payloadJSON) + "." + base64url(signature)
 */
export type LicenseType = 'lifetime' | 'annual' | 'six_months' | 'custom';
export interface LicensePayload {
  v: 1; licenseId: string; licenseKey: string; businessId: string; businessName: string;
  type: LicenseType; issuedAt: number; activatesFrom: number;
  expiresAt: number | null;          // null = lifetime
  maxDevices: number; modules: string[];
}
export type LicenseVerdict =
  | { ok: true; payload: LicensePayload; expiresInMs: number | null }
  | { ok: false; reason: 'malformed' | 'bad_signature' | 'expired' | 'not_yet_valid' | 'revoked' };

const enc = new TextEncoder(); const dec = new TextDecoder();
export const b64u = {
  enc(b: Uint8Array): string {
    let s = ''; for (const c of b) s += String.fromCharCode(c);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  dec(s: string): Uint8Array<ArrayBuffer> {
    const p = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
    const bin = atob(p); const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
  },
};
/** Deterministic JSON: sorted keys, so signatures survive re-serialisation. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

export async function generateKeyPair() {
  const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return {
    privateKeyPkcs8: b64u.enc(new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey))),
    publicKeyRaw: b64u.enc(new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey))),
  };
}
export async function signLicense(p: LicensePayload, privateKeyPkcs8: string): Promise<string> {
  const key = await crypto.subtle.importKey('pkcs8', b64u.dec(privateKeyPkcs8), { name: 'Ed25519' }, false, ['sign']);
  const body = new Uint8Array(enc.encode(canonical(p)));
  const sig = new Uint8Array(await crypto.subtle.sign('Ed25519', key, body));
  return `${b64u.enc(body)}.${b64u.enc(sig)}`;
}
export async function verifyLicense(token: string, publicKeyRaw: string, now = Date.now(),
                                    revoked: ReadonlySet<string> = new Set()): Promise<LicenseVerdict> {
  const parts = token.split('.');
  if (parts.length !== 2) return { ok: false, reason: 'malformed' };
  let body: Uint8Array<ArrayBuffer>, sig: Uint8Array<ArrayBuffer>, payload: LicensePayload;
  try {
    body = b64u.dec(parts[0]); sig = b64u.dec(parts[1]); payload = JSON.parse(dec.decode(body));
  } catch { return { ok: false, reason: 'malformed' }; }
  try {
    const key = await crypto.subtle.importKey('raw', b64u.dec(publicKeyRaw), { name: 'Ed25519' }, false, ['verify']);
    if (!(await crypto.subtle.verify('Ed25519', key, sig, body))) return { ok: false, reason: 'bad_signature' };
  } catch { return { ok: false, reason: 'bad_signature' }; }
  if (payload.v !== 1 || !payload.licenseId || !payload.businessId) return { ok: false, reason: 'malformed' };
  if (revoked.has(payload.licenseId)) return { ok: false, reason: 'revoked' };
  if (now < payload.activatesFrom) return { ok: false, reason: 'not_yet_valid' };
  if (payload.expiresAt !== null && now > payload.expiresAt) return { ok: false, reason: 'expired' };
  return { ok: true, payload, expiresInMs: payload.expiresAt === null ? null : payload.expiresAt - now };
}

/**
 * Periodic online validation policy. `lastOnlineOk` = last time the server confirmed the license.
 * Within the grace window the app keeps working on the signed token alone.
 */
export function onlineCheckState(lastOnlineOk: number, now: number, intervalDays = 7, graceDays = 14) {
  const day = 86_400_000; const age = now - lastOnlineOk;
  if (age <= intervalDays * day) return 'fresh' as const;
  if (age <= (intervalDays + graceDays) * day) return 'grace' as const;
  return 'blocked' as const;
}
