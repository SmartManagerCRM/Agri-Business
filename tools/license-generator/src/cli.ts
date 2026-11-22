#!/usr/bin/env -S npx tsx
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { generateKeyPair } from '@smartmanager/core';
import { seal, open, type VaultFile } from './vault.js';
import { issue, replace, publish, publishKey, revokeRemote, check, ALL_MODULES, type IssuedRecord } from './generator.js';

const dir = process.env.SMLICENSE_HOME ?? join(homedir(), '.smartmanager-licenses');
const keyFile = join(dir, 'signing-key.vault.json'), historyFile = join(dir, 'issued.json');
const api = () => ({ url: process.env.SM_API_URL ?? '', key: process.env.SM_ADMIN_KEY ?? '' });
const ask = (q: string, silent = false) => new Promise<string>((res) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (silent) (rl as any)._writeToOutput = (s: string) => { if (s.includes(q)) process.stdout.write(s); };
  rl.question(q, (a) => { rl.close(); if (silent) process.stdout.write('\n'); res(a); });
});
const history = (): IssuedRecord[] => (existsSync(historyFile) ? JSON.parse(readFileSync(historyFile, 'utf8')) : []);
const save = (h: IssuedRecord[]) => { mkdirSync(dir, { recursive: true }); writeFileSync(historyFile, JSON.stringify(h, null, 2)); };
const flag = (a: string[], n: string) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : undefined; };
const priv = async () => {
  if (!existsSync(keyFile)) throw new Error('No signing key. Run: smlicense init');
  return open(JSON.parse(readFileSync(keyFile, 'utf8')) as VaultFile, process.env.SMLICENSE_PASSPHRASE ?? (await ask('Key passphrase: ', true)));
};

const [cmd, ...rest] = process.argv.slice(2);
try {
  switch (cmd) {
    case 'init': {
      if (existsSync(keyFile)) throw new Error(`Key already exists at ${keyFile}. Refusing to overwrite (would invalidate every issued license).`);
      const pass = process.env.SMLICENSE_PASSPHRASE ?? (await ask('New key passphrase (min 12 chars): ', true));
      const kp = await generateKeyPair(); mkdirSync(dir, { recursive: true });
      writeFileSync(keyFile, JSON.stringify(seal(kp.privateKeyPkcs8, kp.publicKeyRaw, pass), null, 2), { mode: 0o600 });
      console.log(`Signing key created: ${keyFile}\n\nBACK UP THIS FILE AND YOUR PASSPHRASE OFFLINE. If lost, all licenses must be re-issued.\n\nPublic key (embed in app + set LICENSE_PUBLIC_KEY on the Worker):\n${kp.publicKeyRaw}`);
      break;
    }
    case 'publish-key': { const { url, key } = api(); if (!url || !key) throw new Error('set SM_API_URL and SM_ADMIN_KEY first'); await publishKey(url, key, (JSON.parse(readFileSync(keyFile, 'utf8')) as VaultFile).publicKey, rest.includes('--replace')); console.log('Server now trusts your license key.'); break; }
    case 'public-key': console.log((JSON.parse(readFileSync(keyFile, 'utf8')) as VaultFile).publicKey); break;
    case 'create': {
      const rec = await issue({ businessName: flag(rest, 'business') ?? '', businessId: flag(rest, 'business-id'), type: (flag(rest, 'type') ?? 'annual') as any,
        customDays: flag(rest, 'days') ? +flag(rest, 'days')! : undefined, maxDevices: +(flag(rest, 'devices') ?? 3),
        modules: flag(rest, 'modules')?.split(',') ?? ALL_MODULES }, await priv());
      save([...history(), rec]);
      if (!rest.includes('--offline')) { const { url, key } = api(); if (url && key) { await publish(url, key, rec.token); console.log('Registered with API.'); } else console.log('SM_API_URL/SM_ADMIN_KEY not set: register later with `smlicense publish <id>`.'); }
      console.log(`\nLicense ID : ${rec.licenseId}\nKey        : ${rec.licenseKey}\nBusiness   : ${rec.businessName} (${rec.businessId})\nExpires    : ${rec.expiresAt ? new Date(rec.expiresAt).toISOString() : 'never (lifetime)'}\nDevices    : ${rec.maxDevices}\n\nActivation token:\n${rec.token}`);
      break;
    }
    case 'list': for (const r of history()) console.log(`${r.status.padEnd(11)} ${r.licenseKey}  ${r.type.padEnd(10)} ${r.businessName}  exp ${r.expiresAt ? new Date(r.expiresAt).toISOString().slice(0, 10) : '∞'}  ${r.licenseId}`); break;
    case 'publish': { const r = history().find((x) => x.licenseId === rest[0]); if (!r) throw new Error('unknown license id'); const { url, key } = api(); await publish(url, key, r.token); console.log('Registered.'); break; }
    case 'verify': { const v = await check(rest[0], (JSON.parse(readFileSync(keyFile, 'utf8')) as VaultFile).publicKey); console.log(JSON.stringify(v, null, 2)); break; }
    case 'revoke': {
      const h = history(); const r = h.find((x) => x.licenseId === rest[0]); if (!r) throw new Error('unknown license id');
      const { url, key } = api(); if (url && key) await revokeRemote(url, key, r.licenseId);
      r.status = 'revoked'; save(h); console.log('Revoked.' + (url ? '' : ' (API not configured: revoke on the server too!)')); break;
    }
    case 'transfer': { // re-issue for the same business with new device allowance; old license is retired
      const h = history(); const r = h.find((x) => x.licenseId === rest[0]); if (!r) throw new Error('unknown license id');
      const out = await replace(r, { maxDevices: flag(rest, 'devices') ? +flag(rest, 'devices')! : undefined }, await priv());
      const { url, key } = api(); if (url && key) { await publish(url, key, out.fresh.token); await revokeRemote(url, key, r.licenseId); }
      save([...h.filter((x) => x.licenseId !== r.licenseId), out.old, out.fresh]); console.log(`New license ${out.fresh.licenseKey}\n${out.fresh.token}`); break;
    }
    default: console.log('smlicense init | public-key | publish-key [--replace] | create --business "Name" --type lifetime|annual|six_months|custom [--days N] [--devices N] [--modules a,b] [--offline] | list | publish <id> | verify <token> | revoke <id> | transfer <id> [--devices N]');
  }
} catch (e: any) { console.error(`Error: ${e.message}`); process.exit(1); }
