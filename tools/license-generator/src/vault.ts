import { scryptSync, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

/** Private signing key at rest: scrypt(passphrase) → AES-256-GCM. The plaintext key is never written to disk. */
export interface VaultFile { v: 1; publicKey: string; salt: string; iv: string; tag: string; data: string }

const kdf = (pass: string, salt: Buffer) => scryptSync(pass, salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });

export function seal(privateKeyPkcs8: string, publicKey: string, passphrase: string): VaultFile {
  if (passphrase.length < 12) throw new Error('passphrase must be at least 12 characters');
  const salt = randomBytes(16), iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kdf(passphrase, salt), iv);
  const data = Buffer.concat([c.update(privateKeyPkcs8, 'utf8'), c.final()]);
  return { v: 1, publicKey, salt: salt.toString('base64'), iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64') };
}
export function open(f: VaultFile, passphrase: string): string {
  const d = createDecipheriv('aes-256-gcm', kdf(passphrase, Buffer.from(f.salt, 'base64')), Buffer.from(f.iv, 'base64'));
  d.setAuthTag(Buffer.from(f.tag, 'base64'));
  try { return Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8'); }
  catch { throw new Error('wrong passphrase or corrupted key file'); }
}
