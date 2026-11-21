// Browser smoke test against the local dev API. Run: see docs/TESTING.md. Requires Playwright (preinstalled in CI image).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const API = process.env.API ?? 'http://localhost:8787', WEB = process.env.WEB ?? 'http://localhost:4173', OUT = process.env.SHOTS ?? '.';
const TOKEN = process.env.ACTIVATION_TOKEN;
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && !m.text().includes('409 (Conflict)') && errors.push(m.text()));
  await page.goto(WEB);
  await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/01-login-en.png` });
  await page.getByRole('button', { name: 'Activate a new license' }).click();
  await page.getByLabel('Activation token').fill(TOKEN);
  await page.getByLabel('Full name').fill('Ali Ben Salah');
  await page.getByLabel('Username').fill('owner'); await page.getByLabel('Password').fill('correct-horse');
  await page.getByRole('button', { name: 'Activate and create business' }).click();
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor();
  // empty state is honest
  await page.getByText('No stock yet').waitFor();
  // add a product through the UI
  await page.getByRole('button', { name: 'Products', exact: true }).last().click();
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Name').fill('Pomegranate'); await page.getByLabel('SKU').fill('POM-01'); await page.getByLabel('Variety').fill('Gabsi');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Pomegranate · Gabsi').waitFor();
  // duplicate SKU surfaces a translated error
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Name').fill('Dup'); await page.getByLabel('SKU').fill('POM-01'); await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('This SKU already exists').waitFor();
  await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/02-products-en.png` });
  // seed stock from "another device" via the sync API
  const j = (p, body, tok) => fetch(API + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body) }).then((r) => r.json());
  const s = await j('/v1/login', { businessId: 'biz-dev', username: 'owner', password: 'correct-horse', installId: 'seed-device' });
  const prods = await fetch(API + '/v1/products', { headers: { authorization: `Bearer ${s.accessToken}` } }).then((r) => r.json());
  const lot = crypto.randomUUID(), pid = prods[0].id; let seq = 0; const op = (kind, payload) => ({ opId: crypto.randomUUID(), deviceId: 'x', seq: ++seq, kind, createdAt: Date.now(), payload });
  const r = await j('/v1/sync/push', { ops: [op('purchase.create', { lotId: lot, productId: pid, grossQtyG: 2_000_000, unitPriceMillimes: 1200, expensesMillimes: 150_000 }),
    op('stock.receive', { lotId: lot, productId: pid, locationId: 'Warehouse 01', qtyG: 1_950_000, costMillimes: 2_550_000 })] }, s.accessToken);
  assert.deepEqual(r.results.map((x) => x.status), ['confirmed', 'confirmed']); assert.equal(r.results[0].lotNumber.startsWith('LOT-'), true);
  await page.getByRole('button', { name: 'Dashboard', exact: true }).last().click();
  await page.getByText('Balanced').waitFor(); await page.getByText('1,950').first().waitFor();
  await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/03-dashboard-en.png` });
  // Arabic + RTL
  await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: 'Settings' }).first().click();
  await page.getByRole('button', { name: 'AR', exact: true }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
  await page.getByRole('button', { name: 'لوحة القيادة', exact: true }).last().click();
  await page.getByText('متوازن').waitFor();
  await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/04-dashboard-ar.png` });
  for (const nav of ['المنتجات', 'المخزون']) { await page.getByRole('button', { name: nav, exact: true }).last().click(); await page.waitForTimeout(200); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `horizontal overflow on ${nav}`); }
  await page.getByRole('button', { name: 'المزيد' }).click(); await page.waitForTimeout(450); await page.screenshot({ path: `${OUT}/05-drawer-ar.png` });
  assert.deepEqual(errors, [], 'console errors: ' + errors.join('|'));
  await b.close(); console.log('E2E OK');
})().catch((e) => { console.error('E2E FAILED:', e.message); process.exit(1); });
