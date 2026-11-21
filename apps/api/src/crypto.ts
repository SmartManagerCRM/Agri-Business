import { b64u } from '@smartmanager/core';
const enc = new TextEncoder();
const ITER = 100_000; // Cloudflare Workers caps PBKDF2 at 100k iterations

export async function hashPassword(pw: string, salt = crypto.getRandomValues(new Uint8Array(16))): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, k, 256));
  return `pbkdf2$${ITER}$${b64u.enc(salt)}$${b64u.enc(bits)}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, it, s, h] = stored.split('$');
  if (alg !== 'pbkdf2' || +it !== ITER) return false;
  const again = await hashPassword(pw, b64u.dec(s));
  return timingSafeEqual(again.split('$')[3], h);
}
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false; let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0;
}
const hmacKey = (secret: string, use: KeyUsage[]) =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, use);

export interface Claims { uid: string; bid: string; did: string; role: string; exp: number }
export async function signJwt(c: Claims, secret: string): Promise<string> {
  const head = b64u.enc(enc.encode('{"alg":"HS256","typ":"JWT"}')), body = b64u.enc(enc.encode(JSON.stringify(c)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, ['sign']), enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64u.enc(sig)}`;
}
export async function verifyJwt(t: string, secret: string, now = Date.now()): Promise<Claims | null> {
  const p = t.split('.'); if (p.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, ['verify']), b64u.dec(p[2]), enc.encode(`${p[0]}.${p[1]}`));
    if (!ok) return null;
    const c = JSON.parse(new TextDecoder().decode(b64u.dec(p[1]))) as Claims;
    return c.exp > now ? c : null;
  } catch { return null; }
}
export async function sha256(s: string): Promise<string> {
  return b64u.enc(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s))));
}
export const randomToken = (n = 32) => b64u.enc(crypto.getRandomValues(new Uint8Array(n)));
