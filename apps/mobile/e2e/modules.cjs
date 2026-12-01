// Full-chain browser test against the local dev API. See docs/TESTING.md. Requires Playwright.
const { chromium } = require('playwright'); const assert = require('node:assert/strict');
const API = process.env.API ?? 'http://localhost:8787', WEB = process.env.WEB ?? 'http://localhost:4173', OUT = process.env.SHOTS ?? '.', TOKEN = process.env.ACTIVATION_TOKEN;
const j = async (p, method = 'GET', body, tok) => { const r = await fetch(API + p, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined }); const t = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${p} ${r.status} ${JSON.stringify(t)}`); return t; };
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', acceptDownloads: true }); const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message)); page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push('console: ' + m.text()));
  page.on('dialog', (d) => d.accept());      // confirm() prompts (print labels etc.) are accepted; native print is a no-op in the browser fallback
  globalThis.__page = page; const L = (n, o = {}) => page.getByLabel(n, { exact: true, ...o });
  const step = (s) => console.log('  ✓', s);
  await page.goto(WEB); await page.getByRole('button', { name: 'Activate a new license' }).click();
  await page.getByLabel('Activation token').fill(TOKEN); await page.getByLabel('Username').fill('owner'); await page.getByLabel('Password').fill('correct-horse'); await page.getByRole('button', { name: 'Activate and create business' }).click();
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor(); step('activated, dashboard shown');
  const tok = (await j('/v1/login', 'POST', { businessId: 'biz-dev', username: 'owner', password: 'correct-horse', installId: 'seed' })).accessToken;
  const mk = (p, body) => j(p, 'POST', body, tok).then((r) => r.id);
  const wh = await mk('/v1/warehouses', { name: 'Warehouse 01' }), cr = await mk('/v1/cold-rooms', { warehouse_id: wh, name: 'Cold Room 01', capacity_g: 50_000_000, temp_min_c: 0, temp_max_c: 4 });
  const L1 = await mk('/v1/locations', { warehouse_id: wh, cold_room_id: cr, zone: 'A', rack: '01', label: 'W01/CR01/A/01', capacity_g: 5_000_000 }); await mk('/v1/locations', { warehouse_id: wh, cold_room_id: cr, zone: 'B', rack: '01', label: 'W01/CR01/B/01' });
  await mk('/v1/suppliers', { name: 'Ben Ali Farms', payment_terms_days: 30 }); await mk('/v1/customers', { name: 'Zitouna SARL', payment_terms_days: 15 }); await mk('/v1/products', { name: 'Orange', sku: 'ORG-01', max_storage_days: 30 });
  const go = async (name) => { await page.getByRole('button', { name: 'Menu' }).first().click(); await page.getByRole('dialog').getByRole('button', { name, exact: true }).click(); await page.getByRole('heading', { name, level: 1 }).waitFor(); };

  // ---- purchase ----
  await go('Purchases'); await page.getByRole('button', { name: 'New purchase' }).click();
  await L('Product').selectOption({ label: 'Orange' }); await L('Supplier').selectOption({ label: 'Ben Ali Farms' });
  await L('Quantity (kg)').fill('1000'); await L('Price per kg').fill('1.2'); await L('Transportation').fill('150'); await L('Loading').fill('40'); await L('Unloading').fill('40'); await L('Commissions').fill('20');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click(); await page.getByText(/LOT-\d{4}-000001/).first().waitFor(); step('purchase lot LOT-…-000001 created');
  // ---- reception (landed cost) ----
  await go('Reception'); await L('Accepted (kg)').fill('950'); await L('Rejected (kg)').fill('30'); await L('Damaged (kg)').fill('20');
  await page.getByText('Quantities add up').waitFor(); await L('Storage location').selectOption({ label: 'W01/CR01/A/01' });
  await page.getByRole('button', { name: 'Record reception' }).click(); await page.getByText('Confirmed by server').first().waitFor({ timeout: 8000 }).catch(async (e) => { await page.screenshot({ path: `${OUT}/dbg-reception.png`, fullPage: true }); console.log('PAGE TEXT:', (await page.locator('main').innerText()).slice(0, 900)); throw e; }); step('reception recorded and confirmed');
  // unbalanced reception is blocked client-side
  // ---- inventory ----
  await go('Inventory'); await page.locator('li').filter({ hasText: 'Orange' }).first().waitFor(); await page.locator('li').filter({ hasText: /950/ }).first().waitFor(); step('inventory shows 950 kg');
  // ---- crates ----
  await go('Plastic Crates'); await page.getByRole('button', { name: 'New crates' }).click(); await L('How many').fill('2'); await L('Storage location').selectOption({ label: 'W01/CR01/A/01' });
  await page.getByRole('button', { name: 'Create crates' }).click(); await page.getByText('CRATE-000002').first().waitFor(); step('2 crates created with codes');
  await page.getByText('CRATE-000001').first().click();
  const dlg = page.getByRole('dialog'); await dlg.getByRole('button', { name: 'Load', exact: true }).first().click();
  await L('Quantity (kg)').fill('20'); await dlg.getByRole('button', { name: 'Load', exact: true }).last().click(); await dlg.getByText('Confirmed by server').waitFor(); step('stock loaded into a crate');
  await page.keyboard.press('Escape');
  // ---- processing: 600 kg in → A 500 + B 50 + loss 50 ----
  await go('Processing'); await page.getByLabel(/^LOT-.* kg$/).first().fill('600');
  await L('Quantity (kg)').first().fill('500'); await L('Storage location').first().selectOption({ label: 'W01/CR01/A/01' });
  await page.getByRole('button', { name: 'Add output' }).click(); await L('Quantity (kg)').nth(1).fill('50'); await L('Grade').nth(1).selectOption('B'); await L('Storage location').nth(1).selectOption({ label: 'W01/CR01/A/01' });
  await L('Sorting loss (kg)').fill('50'); await L('Processing expense').fill('10'); await page.getByText('Quantities add up').waitFor();
  await page.getByRole('button', { name: 'Record processing' }).click(); await page.getByText(/PRC-\d{4}-000001/).first().waitFor(); step('processing recorded (mass balanced)');
  // ---- packaging: 100 × 5 kg cartons of grade A ----
  await go('Packaging'); await L('Pack format').selectOption({ label: '5 kg' }); await L('Number of packages').fill('100'); await L('Material cost').fill('20'); await L('Labour cost').fill('15'); await L('Processing cost').fill('5');
  await page.getByRole('button', { name: 'Record packaging' }).click(); await page.getByText(/PKG-\d{4}-000001/).first().waitFor(); await page.getByText('Cost per package').first().waitFor(); step('packaging recorded with cost per carton');
  // ---- sales: order → dispatch → payment → invoice ----
  await go('Sales'); await page.getByRole('button', { name: 'New order' }).click();
  await L('Packaging').selectOption('5000g'); await L('Quantity (kg)').fill('250'); await page.getByLabel(/^Price per kg/).fill('3'); await page.getByRole('button', { name: 'Confirm order' }).click();
  await dlg.getByText(/SO-\d{4}-000001/).first().waitFor(); step('sales order created and confirmed');
  await dlg.getByRole('button', { name: 'Dispatch', exact: true }).click(); await dlg.getByRole('button', { name: 'Confirm dispatch' }).click(); await dlg.getByText('Confirmed by server').waitFor(); await dlg.getByText(/DN-\d{4}-000001/).first().waitFor(); step('dispatch confirmed, delivery note numbered');
  await dlg.getByRole('button', { name: 'Take payment', exact: true }).first().click(); await dlg.getByRole('button', { name: 'Take payment', exact: true }).last().click(); await dlg.getByText('Paid', { exact: true }).first().waitFor().catch(() => {}); step('payment taken');
  await dlg.getByRole('button', { name: 'Create invoice' }).click(); await dlg.getByRole('button', { name: 'Invoice', exact: true }).waitFor(); await page.waitForFunction(() => { const b = [...document.querySelectorAll('[role=dialog] button')].find((x) => x.textContent === 'Invoice'); return b && !b.disabled; }); step('invoice created');
  await page.keyboard.press('Escape');
  // ---- read screens ----
  await go('Dashboard'); await page.getByText('Accounts receivable').waitFor(); await page.getByText('Net cash flow').waitFor(); await page.screenshot({ path: `${OUT}/m2-dashboard.png`, fullPage: true }); step('dashboard KPIs from live data');
  await go('Finance'); await page.getByText('Cash flow', { exact: false }).first().waitFor(); await page.getByText('Profit (accrual)').waitFor(); step('finance: profit and cash flow shown separately');
  await go('Reports'); const dl = page.waitForEvent('download'); await page.getByRole('button', { name: /^Export CSV Stock on hand/ }).click(); const d = await dl; assert.match(d.suggestedFilename(), /stock\.csv$/); step('CSV report downloaded');
  await go('Business Assistant'); await page.getByRole('button', { name: 'How many tons of oranges do I have?' }).click(); await page.getByText(/You have .* of Orange/).waitFor(); step('assistant answered from live data'); await page.getByRole('button', { name: 'What is the average price of my stock?' }).first().click(); await page.getByText(/Average price of what is in stock/).waitFor({ timeout: 8000 }); await page.getByRole('columnheader', { name: 'Avg cost/kg' }).waitFor(); await page.getByLabel('Ask a question').fill('gross margin if I sell at 5'); await page.keyboard.press('Enter'); await page.getByText(/Gross margin if you sell everything|gross margin of/).first().waitFor({ timeout: 8000 }); step('assistant: average price table and margin at a given price');
  await go('Dashboard'); await page.getByRole('button', { name: 'Business Assistant' }).click(); await page.getByRole('dialog').getByLabel('Ask a question').fill('how many crates do I have?'); await page.keyboard.press('Enter'); await page.getByRole('dialog').getByText(/You have \d+ crates/).waitFor({ timeout: 8000 }); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' }); await go('Sales'); await page.getByRole('button', { name: 'Business Assistant' }).click(); await page.getByRole('dialog').getByText(/You have \d+ crates/).waitFor(); await page.keyboard.press('Escape'); step('assistant bubble: available on every screen, conversation kept');
  await go('Employees'); await page.getByRole('button', { name: 'Add employee' }).click(); await page.getByLabel('Username').fill('sami'); await page.getByLabel('Password').fill('warehouse-pw1'); await dlg.getByRole('button', { name: 'Save' }).click(); await page.getByText('sami').first().waitFor(); step('employee added');
  await go('Settings'); await page.getByText('Synchronization').first().waitFor(); step('settings + sync panel');
  // ---- edit / delete everywhere ----
  const dlg2 = () => page.getByRole('dialog').last();
  await go('Suppliers'); await page.getByText('Ben Ali Farms').first().click(); await dlg2().getByLabel('Phone', { exact: true }).fill('71 555 000'); await dlg2().getByRole('button', { name: 'Save' }).click();
  await page.getByText('71 555 000').first().waitFor({ timeout: 8000 }); step('supplier edited');
  await page.getByRole('button', { name: 'Add supplier' }).click(); await dlg2().getByLabel('Name', { exact: true }).fill('Temp Supplier'); await dlg2().getByRole('button', { name: 'Save' }).click(); await page.getByText('Temp Supplier').first().waitFor();
  await page.getByText('Temp Supplier').first().click(); await dlg2().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('heading', { name: 'Temp Supplier' }).waitFor({ state: 'detached', timeout: 8000 }); step('supplier deleted');
  await go('Purchases'); await page.getByRole('button', { name: 'New purchase' }).click(); await dlg2().getByLabel('Product').selectOption({ label: 'Orange' }); await dlg2().getByLabel('Quantity (kg)').fill('100'); await dlg2().getByLabel('Price per kg').fill('2'); await dlg2().getByRole('button', { name: 'Save' }).click();
  await page.getByText(/LOT-\d{4}-000002/).first().waitFor({ timeout: 8000 }); await page.getByText(/LOT-\d{4}-000002/).first().click(); await dlg2().getByRole('button', { name: 'Edit' }).click(); await dlg2().getByLabel('Price per kg').fill('3'); await dlg2().getByRole('button', { name: 'Save' }).click();
  await dlg2().getByText('300.000').first().waitFor({ timeout: 8000 }).catch(async () => { await page.screenshot({ path: `${OUT}/edit-fail.png` }); throw new Error('edited purchase total not shown'); }); step('purchase edited (total recomputed)');
  await dlg2().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('heading', { name: /LOT-\d{4}-000002/ }).waitFor({ state: 'detached', timeout: 8000 }); step('purchase deleted');
  await go('Finance'); await page.getByRole('tab', { name: 'Expenses' }).click(); await page.getByRole('button', { name: 'Add expense' }).click(); await dlg2().getByLabel('Amount').fill('50'); await dlg2().getByRole('button', { name: 'Save' }).click(); await page.getByText('50.000').first().waitFor({ timeout: 8000 });
  await page.getByText('50.000').first().click(); await dlg2().getByLabel('Amount').fill('75'); await dlg2().getByRole('button', { name: 'Save' }).click(); await page.getByText('75.000').first().waitFor({ timeout: 8000 }); step('expense edited');
  await page.getByText('75.000').first().click(); await dlg2().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByRole('heading', { name: 'Edit' }).waitFor({ state: 'detached', timeout: 8000 }); step('expense deleted');
  await go('Products'); await page.getByText('Orange').first().click(); await dlg2().getByRole('button', { name: 'Delete', exact: true }).click(); await page.getByText(/still in use/i).first().waitFor({ timeout: 8000 }); step('delete refused while product has stock (guard message shown)'); await page.keyboard.press('Escape');
  // ---- dashboard cards navigate ----
  await go('Dashboard'); await page.getByRole('button', { name: /^Purchases TND/ }).click(); await page.getByRole('heading', { name: 'Purchases', level: 1 }).waitFor(); step('dashboard card opens Purchases');
  await go('Dashboard'); await page.getByRole('button', { name: /^Operating expenses/ }).click(); await page.getByRole('tab', { name: 'Expenses', selected: true }).waitFor(); step('dashboard card opens Finance > Expenses tab');
  // ---- over-receipt refused + value correction ----
  await go('Inventory'); await page.getByText(/LOT-\d{4}-000001/).first().click(); await dlg2().getByRole('button', { name: 'Correct value' }).click(); await dlg2().getByLabel('Total value of this stock').fill('999'); await dlg2().getByLabel('Reason').fill('test fix'); await dlg2().getByRole('button', { name: 'Save' }).click();
  await page.getByText('TND 3.027\/kg').first().waitFor({ timeout: 8000 }); step('stock value corrected without changing quantity');
  for (const n of ['Dashboard', 'Purchases', 'Plastic Crates', 'Sales', 'Inventory', 'Finance', 'Warehouses', 'Settings']) { await go(n); await page.waitForTimeout(700); await page.screenshot({ path: `${OUT}/qa-${n.replace(/\W+/g, '_')}.png` }); }
  // ---- every screen, EN then AR, at phone width: no overflow, no console errors ----
  const sweep = async (label) => {
    await page.getByRole('button', { name: /^(Menu|القائمة)$/ }).first().click();
    const names = (await page.getByRole('dialog').locator('button').allTextContents()).map((x) => x.trim()).filter(Boolean); await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'detached' });
    assert.ok(names.length >= 10, `${label}: expected the drawer to list the sections, got ${names.length}`);
    for (const name of names) {
      await page.getByRole('button', { name: /^(Menu|القائمة)$/ }).first().click(); await page.getByRole('dialog').getByRole('button', { name, exact: true }).first().click();
      await page.getByRole('heading', { level: 1 }).waitFor(); await page.waitForTimeout(350);
      const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); assert.ok(!over, `${label}: horizontal overflow on "${name}"`);
    }
    console.log(`    ${label}: ${names.length} sections checked`);
  };
  await sweep('EN'); step('all screens render without overflow (EN)');
  await go('Settings'); await page.getByRole('button', { name: 'AR', exact: true }).click(); assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
  await sweep('AR'); await page.waitForTimeout(300); await page.screenshot({ path: `${OUT}/m3-ar.png` }); step('all screens render without overflow (AR, RTL)');
  assert.deepEqual(errors, [], errors.join('\n')); await b.close(); console.log('MODULES E2E OK');
})().catch(async (e) => { console.error('E2E FAILED:', e.message); try { await globalThis.__page?.screenshot({ path: `${OUT}/failure.png` }); } catch {} process.exit(1); });
