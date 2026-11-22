// Drives index.html from file:// against a local API (cd apps/api && NO_ENV_KEY=1 npx tsx dev/local.ts). Needs Playwright.
const { chromium } = require('playwright'); const assert = require('node:assert/strict'); const path = require('node:path');
const API = 'http://localhost:8787', FILE = 'file://' + path.resolve(__dirname, '../index.html'), OUT = process.env.SHOTS ?? '.';
const post = (p, b, h = {}) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(async (r) => ({ s: r.status, b: await r.json().catch(() => ({})) }));
let token0;
(async () => {
  const br = await chromium.launch(); const ctx = await br.newContext({ viewport: { width: 900, height: 900 } }); const page = await ctx.newPage(); const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(FILE);
  await page.screenshot({ path: `${OUT}/t1-setup.png` });
  // weak / mismatched passphrases are refused
  await page.fill('#pw1', 'short'); await page.fill('#pw2', 'short'); await page.click('#btnCreateKey'); await page.getByText('must have at least 12').waitFor();
  await page.fill('#pw1', 'my-long-passphrase-1'); await page.fill('#pw2', 'my-long-passphrase-2'); await page.click('#btnCreateKey'); await page.getByText('are different').waitFor();
  await page.fill('#pw2', 'my-long-passphrase-1'); await page.click('#btnCreateKey');
  await page.locator('#main').waitFor();
  // settings: server + admin key
  await page.fill('#apiUrl', API); await page.fill('#adminKey', 'dev-admin'); await page.click('#btnSaveSettings'); await page.getByText('Saved.').waitFor();
  // wrong admin key is reported clearly
  await page.fill('#adminKey', 'wrong'); await page.click('#btnSaveSettings');
  await page.fill('#biz', 'Ferme El Baraka'); await page.click('#btnCreate'); await page.getByText('admin key is wrong').waitFor();
  await page.fill('#adminKey', 'dev-admin'); await page.click('#btnSaveSettings');
  // server already trusts a DIFFERENT key (e.g. tool opened from a new location) -> clear message, then replace works
  assert.equal((await post('/v1/admin/license-key', { publicKey: 'A'.repeat(43) }, { 'x-admin-key': 'dev-admin' })).s, 200);
  await page.getByRole('button', { name: 'Register' }).click(); await page.getByText('already trusts a different license key').first().waitFor();
  await page.screenshot({ path: `${OUT}/t4-keyconflict.png` });
  page.once('dialog', (d) => d.accept()); await page.click('#btnReplaceKey'); await page.getByText('now trusts this tool').waitFor();
  // backup banner disappears once the backup is downloaded
  assert.ok(await page.locator('#backupBanner').isVisible());
  const dl = page.waitForEvent('download'); await page.click('#btnBackup2'); assert.equal((await dl).suggestedFilename(), 'smartmanager-key-backup.json'); assert.ok(!(await page.locator('#backupBanner').isVisible()));
  // register the not-yet-registered one from the list
  await page.getByRole('button', { name: 'Register' }).click(); await page.getByText('Registered.').waitFor();
  // a normal, custom-duration license
  await page.selectOption('#type', 'custom'); await page.fill('#days', '45'); await page.fill('#devices', '2'); await page.fill('#biz', 'Société Zitouna'); await page.click('#btnCreate');
  await page.getByText('Ready: registered on the server').waitFor();
  const token = await page.inputValue('#rToken'); const key = await page.textContent('#rKey'); assert.match(key, /^SMAB(-[2-9A-HJKMNP-Z]{4}){4}$/);
  await page.screenshot({ path: `${OUT}/t2-created.png` });
  // copy must work even where the Clipboard API is blocked (Android content:// pages)
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }));
  await page.click('#btnCopy'); await page.getByRole('button', { name: 'Copied ✓' }).waitFor();
  await page.evaluate(() => { document.execCommand = () => false; });           // …and if even that fails, show a manual-copy box
  await page.locator('tr', { hasText: 'Zitouna' }).getByRole('button', { name: 'Copy token' }).click(); await page.getByText('blocked automatic copy').waitFor();
  assert.equal(await page.inputValue('#manualBox'), token0 = await page.inputValue('#rToken'));
  // the token must activate a real business on the server, with the right terms
  const act = await post('/v1/activate', { licenseToken: token, username: 'owner', password: 'correct-horse', installId: 'phone-1' });
  assert.equal(act.s, 201, JSON.stringify(act.b)); assert.equal(act.b.license.maxDevices, 2); assert.equal(act.b.businessName, 'Société Zitouna');
  assert.ok(Math.abs(act.b.license.expiresAt - Date.now() - 45 * 86400000) < 60000);
  // re-activating is refused; tampering is refused
  assert.equal((await post('/v1/activate', { licenseToken: token, username: 'x', password: 'correct-horse', installId: 'p2' })).s, 409);
  const [body, sig] = token.split('.'); const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), maxDevices: 999 })).toString('base64url');
  assert.equal((await post('/v1/activate', { licenseToken: forged + '.' + sig, username: 'x', password: 'correct-horse', installId: 'p3' })).b.error.code, 'license_bad_signature');
  // revoke from the list → the running app is cut off
  page.once('dialog', (d) => d.accept()); await page.locator('tr', { hasText: 'Zitouna' }).getByRole('button', { name: 'Revoke' }).click(); await page.getByText('Revoked.').waitFor();
  const me = await fetch(API + '/v1/me', { headers: { authorization: 'Bearer ' + act.b.accessToken } }).then((r) => r.json()); assert.equal(me.error.code, 'license_revoked');
  // lock → reload → wrong passphrase refused → right passphrase restores history
  await page.reload(); await page.fill('#pwU', 'nope-nope-nope-1'); await page.click('#btnUnlock'); await page.getByText('Wrong passphrase').waitFor();
  await page.fill('#pwU', 'my-long-passphrase-1'); await page.click('#btnUnlock'); await page.locator('#main').waitFor();
  assert.equal(await page.locator('#hist tbody tr').count(), 2); assert.equal(await page.inputValue('#adminKey'), 'dev-admin');
  // secrets are not stored in clear text
  const raw = await page.evaluate(() => localStorage.getItem('smartmanager-license-tool-v1')); assert.ok(!raw.includes('dev-admin')); assert.ok(!/"priv"/.test(raw));
  await page.screenshot({ path: `${OUT}/t3-history.png`, fullPage: true });
  // publish an app update from the tool; the public endpoint then announces it
  await page.locator('#settings summary').click(); await page.fill('#appVer', 'abc'); await page.click('#btnPublishApp'); await page.getByText('Version must look like').waitFor();
  await page.fill('#appVer', '1.2.0'); await page.fill('#appUrl', 'https://example.com/SmartManager-1.2.0.apk'); await page.fill('#appNotes', 'Crate printing'); await page.click('#btnPublishApp'); await page.getByText('Published version 1.2.0').waitFor();
  assert.deepEqual(await fetch(API + '/v1/app/version').then((r) => r.json()), { version: '1.2.0', downloadUrl: 'https://example.com/SmartManager-1.2.0.apk', notes: 'Crate printing' });
  assert.deepEqual(errs, []); await br.close(); console.log('LICENSE TOOL E2E OK');
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
