import { describe, it, expect, beforeAll } from 'vitest';
import { generateKeyPair, signLicense } from '@smartmanager/core';
import { setup, uuid } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 60_000);
const admin = { 'x-admin-key': 'admin-key' };

describe('licensing & activation', () => {
  it('activates a registered license, creating business + owner + device', async () => {
    const b = await S.newBusiness();
    expect(b.res.status).toBe(201);
    expect(b.res.body.user.role).toBe('owner'); expect(b.res.body.license.maxDevices).toBe(2);
  });
  it('rejects a license signed with a foreign private key', async () => {
    const evil = await generateKeyPair();
    const { p } = await S.mkLicense({}, false);
    const token = await signLicense(p, evil.privateKeyPkcs8);
    expect((await S.call('POST', '/v1/admin/licenses', { token }, undefined, admin)).status).toBe(400);
    const r = await S.call('POST', '/v1/activate', { licenseToken: token, username: 'o', password: 'password1', installId: 'd' });
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('license_bad_signature');
  });
  it('requires the admin key to register or revoke licenses', async () => {
    const { token } = await S.mkLicense({}, false);
    expect((await S.call('POST', '/v1/admin/licenses', { token })).status).toBe(401);
    expect((await S.call('POST', '/v1/admin/licenses', { token }, undefined, { 'x-admin-key': 'nope' })).status).toBe(401);
  });
  it('refuses unregistered licenses and double activation', async () => {
    const { token } = await S.mkLicense({}, false);
    expect((await S.call('POST', '/v1/activate', { licenseToken: token, username: 'o', password: 'password1', installId: 'd' })).body.error.code).toBe('license_unknown');
    const b = await S.newBusiness();
    const again = await S.call('POST', '/v1/activate', { licenseToken: b.token, username: 'x', password: 'password1', installId: 'd2' });
    expect(again.status).toBe(409);
  });
  it('simultaneous activations create exactly one business', async () => {
    const { p, token } = await S.mkLicense();
    const rs = await Promise.all([1, 2].map((i) => S.call('POST', '/v1/activate', { licenseToken: token, username: `o${i}`, password: 'password1', installId: `d${i}` })));
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(Number((await S.db.query('SELECT count(*) c FROM businesses WHERE id=$1', [p.businessId]))[0].c)).toBe(1);
  });
  it('revoked license blocks activation, login and live sessions immediately', async () => {
    const b = await S.newBusiness();
    expect((await S.call('GET', '/v1/me', undefined, b.access)).status).toBe(200);
    await S.call('POST', `/v1/admin/licenses/${b.p.licenseId}/revoke`, {}, undefined, admin);
    expect((await S.call('GET', '/v1/me', undefined, b.access)).body.error.code).toBe('license_revoked');
    const l = await S.call('POST', '/v1/login', { businessId: b.p.businessId, username: 'owner', password: 'correct-horse', installId: 'x' });
    expect(l.status).toBe(403);
  });
  it('expired license blocks access (server clock)', async () => {
    const b = await S.newBusiness({ expiresAt: S.clock.t + 1000 });
    expect((await S.call('GET', '/v1/me', undefined, b.access)).status).toBe(200);
    S.clock.t += 5000;
    const r = await S.call('GET', '/v1/me', undefined, b.access);
    expect(r.status).toBe(403); expect(r.body.error.code).toBe('license_expired');
    S.clock.t -= 5000;
  });
});

describe('authentication, devices, employees', () => {
  it('locks the account after 5 bad passwords, then recovers after the lock window', async () => {
    const b = await S.newBusiness(); const bid = b.p.businessId;
    for (let i = 0; i < 5; i++) expect((await S.call('POST', '/v1/login', { businessId: bid, username: 'owner', password: 'bad-password', installId: 'z' })).status).toBe(401);
    expect((await S.call('POST', '/v1/login', { businessId: bid, username: 'owner', password: 'correct-horse', installId: 'z' })).status).toBe(429);
    S.clock.t += 16 * 60_000;
    expect((await S.call('POST', '/v1/login', { businessId: bid, username: 'owner', password: 'correct-horse', installId: 'z' })).status).toBe(200);
  });
  it('enforces device limit and revocation takes effect at once', async () => {
    const b = await S.newBusiness(); const bid = b.p.businessId;
    const login = (id: string) => S.call('POST', '/v1/login', { businessId: bid, username: 'owner', password: 'correct-horse', installId: id });
    const d2 = await login('dev-2'); expect(d2.status).toBe(200);
    expect((await login('dev-3')).body.error.code).toBe('device_limit');
    const list = (await S.call('GET', '/v1/devices', undefined, b.access)).body;
    const second = list.find((d: any) => !d.revoked && d.id !== undefined && d.name === '' ) ?? list[1];
    await S.call('POST', `/v1/devices/${list[1].id}/revoke`, {}, b.access);
    expect((await S.call('GET', '/v1/me', undefined, d2.body.accessToken)).body.error.code).toBe('access_revoked');
    expect((await login('dev-2')).body.error.code).toBe('device_revoked');
    expect((await login('dev-3')).status).toBe(200); // slot freed
    expect(second).toBeTruthy();
  });
  it('rotates refresh tokens and kills the device family on reuse', async () => {
    const b = await S.newBusiness();
    const r1 = await S.call('POST', '/v1/refresh', { refreshToken: b.refresh }); expect(r1.status).toBe(200);
    const replay = await S.call('POST', '/v1/refresh', { refreshToken: b.refresh }); expect(replay.status).toBe(401);
    expect((await S.call('POST', '/v1/refresh', { refreshToken: r1.body.refreshToken })).status).toBe(401); // family revoked
  });
  it('owner manages employees; operator cannot; suspension is immediate; reset invalidates sessions', async () => {
    const b = await S.newBusiness(); const bid = b.p.businessId;
    const e = await S.call('POST', '/v1/employees', { username: 'Sami', password: 'warehouse-pw1', role: 'warehouse_operator' }, b.access);
    expect(e.status).toBe(201);
    expect((await S.call('POST', '/v1/employees', { username: 'sami', password: 'warehouse-pw1', role: 'accountant' }, b.access)).status).toBe(409);
    expect((await S.call('POST', '/v1/employees', { username: 'x', password: 'warehouse-pw1', role: 'owner' }, b.access)).status).toBe(400);
    const op = await S.call('POST', '/v1/login', { businessId: bid, username: 'sami', password: 'warehouse-pw1', installId: 'op-dev' });
    expect(op.status).toBe(200);
    expect((await S.call('POST', '/v1/employees', { username: 'y', password: 'warehouse-pw1', role: 'accountant' }, op.body.accessToken)).status).toBe(403);
    expect((await S.call('POST', '/v1/products', { name: 'Orange', sku: 'ORG' }, op.body.accessToken)).status).toBe(403);
    await S.call('POST', `/v1/employees/${e.body.id}/suspend`, {}, b.access);
    expect((await S.call('GET', '/v1/me', undefined, op.body.accessToken)).status).toBe(403);
    await S.call('POST', `/v1/employees/${e.body.id}/suspend`, { suspended: false }, b.access);
    await S.call('POST', `/v1/employees/${e.body.id}/reset-password`, { password: 'brand-new-pw1' }, b.access);
    expect((await S.call('POST', '/v1/login', { businessId: bid, username: 'sami', password: 'warehouse-pw1', installId: 'op-dev' })).status).toBe(401);
    expect((await S.call('POST', '/v1/login', { businessId: bid, username: 'sami', password: 'brand-new-pw1', installId: 'op-dev' })).status).toBe(200);
  });
  it('rejects forged / tampered / missing tokens', async () => {
    const b = await S.newBusiness();
    expect((await S.call('GET', '/v1/me')).status).toBe(401);
    expect((await S.call('GET', '/v1/me', undefined, b.access.slice(0, -2) + 'xx')).status).toBe(401);
  });
});

describe('tenant isolation', () => {
  it('business B can never read or touch business A data, even with A ids', async () => {
    const A = await S.newBusiness(), B = await S.newBusiness();
    const prod = (await S.call('POST', '/v1/products', { name: 'Pomegranate', sku: 'POM' }, A.access)).body.id;
    expect((await S.call('GET', '/v1/products', undefined, B.access)).body).toEqual([]);
    // same SKU is fine in another tenant
    expect((await S.call('POST', '/v1/products', { name: 'Pomegranate', sku: 'POM' }, B.access)).status).toBe(201);
    // B tries to buy A's product → rejected, nothing created
    const op = { opId: uuid(), deviceId: 'x', seq: 1, kind: 'purchase.create', createdAt: 1, payload: { lotId: uuid(), productId: prod, grossQtyG: 1000, unitPriceMillimes: 1000 } };
    const r = await S.call('POST', '/v1/sync/push', { ops: [op] }, B.access);
    expect(r.body.results[0].status).toBe('rejected');
    expect(Number((await S.db.query('SELECT count(*) c FROM purchase_lots WHERE business_id=$1', [B.p.businessId]))[0].c)).toBe(0);
    // A's lot cannot receive stock from B
    const lot = uuid();
    await S.call('POST', '/v1/sync/push', { ops: [{ ...op, opId: uuid(), payload: { ...op.payload, lotId: lot } }] }, A.access);
    const rcv = await S.call('POST', '/v1/sync/push', { ops: [{ opId: uuid(), deviceId: 'x', seq: 2, kind: 'stock.receive', createdAt: 1, payload: { lotId: lot, productId: prod, locationId: 'W1', qtyG: 500, costMillimes: 10 } }] }, B.access);
    expect(rcv.body.results[0].code).toBe('unknown_lot');
    expect((await S.call('GET', '/v1/inventory', undefined, B.access)).body).toEqual([]);
  });
  it("a client-supplied business id in the body is ignored", async () => {
    const A = await S.newBusiness(), B = await S.newBusiness();
    const r = await S.call('POST', '/v1/products', { name: 'X', sku: 'X1', business_id: B.p.businessId, businessId: B.p.businessId }, A.access);
    expect(r.status).toBe(201);
    expect((await S.call('GET', '/v1/products', undefined, B.access)).body).toEqual([]);
    expect((await S.call('GET', '/v1/products', undefined, A.access)).body).toHaveLength(1);
  });
});

describe('sync, inventory ledger & idempotency', () => {
  const mk = async () => {
    const b = await S.newBusiness();
    const pid = (await S.call('POST', '/v1/products', { name: 'Orange', sku: 'ORG' }, b.access)).body.id as string;
    let seq = 0;
    const op = (kind: string, payload: any, opId = uuid()) => ({ opId, deviceId: 'x', seq: ++seq, kind, createdAt: S.clock.t, payload });
    const push = (ops: any[]) => S.call('POST', '/v1/sync/push', { ops }, b.access);
    return { b, pid, op, push };
  };
  const lot = (pid: string, qty = 1_000_000) => ({ lotId: uuid(), productId: pid, grossQtyG: qty, unitPriceMillimes: 1200, expensesMillimes: 0 });

  it('assigns sequential lot numbers and receives stock', async () => {
    const { pid, op, push } = await mk();
    const l1 = lot(pid), l2 = lot(pid);
    const r = await push([op('purchase.create', l1), op('purchase.create', l2)]);
    expect(r.body.results.map((x: any) => x.lotNumber)).toEqual(['LOT-2026-000001', 'LOT-2026-000002']);
  });
  it('is idempotent: replaying the same batch changes nothing', async () => {
    const { b, pid, op, push } = await mk(); const l = lot(pid);
    const ops = [op('purchase.create', l), op('stock.receive', { lotId: l.lotId, productId: pid, locationId: 'W1', qtyG: 1_000_000, costMillimes: 1_200_000 })];
    expect((await push(ops)).body.results.map((x: any) => x.status)).toEqual(['confirmed', 'confirmed']);
    expect((await push(ops)).body.results.map((x: any) => x.status)).toEqual(['duplicate', 'duplicate']);
    const inv = (await S.call('GET', '/v1/inventory', undefined, b.access)).body;
    expect(inv).toHaveLength(1); expect(inv[0].qty_g).toBe(1_000_000);
  });
  it('FIFO across lots, preserves cost, never oversells, and the ledger reconciles', async () => {
    const { b, pid, op, push } = await mk(); const l1 = lot(pid, 1000), l2 = lot(pid, 1000);
    await push([op('purchase.create', l1), op('purchase.create', l2),
      op('stock.receive', { lotId: l1.lotId, productId: pid, locationId: 'W1', qtyG: 1000, costMillimes: 1000, receivedAt: 1 }),
      op('stock.receive', { lotId: l2.lotId, productId: pid, locationId: 'W1', qtyG: 1000, costMillimes: 2000, receivedAt: 2 })]);
    const w = await push([op('stock.withdraw', { productId: pid, qtyG: 1500, strategy: 'FIFO' })]);
    expect(w.body.results[0].legs.map((l: any) => [l.qtyG, l.costMillimes])).toEqual([[1000, 1000], [500, 1000]]);
    const over = await push([op('stock.withdraw', { productId: pid, qtyG: 501 })]);
    expect(over.body.results[0]).toMatchObject({ status: 'conflict', code: 'insufficient_stock' });
    expect((await S.call('GET', '/v1/inventory', undefined, b.access)).body.map((r: any) => r.qty_g)).toEqual([500]);
    expect((await S.call('GET', '/v1/inventory/reconcile', undefined, b.access)).body.ok).toBe(true);
  });
  it('a failed op is recorded once and not retried; later ops in the batch still apply', async () => {
    const { pid, op, push } = await mk();
    const bad = op('stock.withdraw', { productId: pid, qtyG: 5 });
    const r1 = await push([bad]); expect(r1.body.results[0].status).toBe('conflict');
    expect((await push([bad])).body.results[0].status).toBe('duplicate');
  });
  it('rejects invalid quantities and unknown kinds', async () => {
    const { pid, op, push } = await mk();
    const r = await push([op('stock.withdraw', { productId: pid, qtyG: -5 }), op('stock.withdraw', { productId: pid, qtyG: 1.5 }), op('nope', {})]);
    expect(r.body.results.map((x: any) => x.code)).toEqual(['invalid_qty', 'invalid_qty', 'unknown_kind']);
  });
  it('database itself refuses ledger edits and negative balances', async () => {
    const { b, pid, op, push } = await mk(); const l = lot(pid, 100);
    await push([op('purchase.create', l), op('stock.receive', { lotId: l.lotId, productId: pid, locationId: 'W1', qtyG: 100, costMillimes: 5 })]);
    await expect(S.db.query('UPDATE inventory_transactions SET delta_qty_g=1 WHERE business_id=$1', [b.p.businessId])).rejects.toThrow(/append-only/);
    await expect(S.db.query('DELETE FROM inventory_transactions WHERE business_id=$1', [b.p.businessId])).rejects.toThrow(/append-only/);
    await expect(S.db.query('UPDATE inventory_balances SET qty_g=-1 WHERE business_id=$1', [b.p.businessId])).rejects.toThrow();
  });
  it('detects silent balance tampering via reconcile', async () => {
    const { b, pid, op, push } = await mk(); const l = lot(pid, 100);
    await push([op('purchase.create', l), op('stock.receive', { lotId: l.lotId, productId: pid, locationId: 'W1', qtyG: 100, costMillimes: 5 })]);
    await S.db.query('UPDATE inventory_balances SET qty_g=qty_g+7 WHERE business_id=$1', [b.p.businessId]);
    const r = (await S.call('GET', '/v1/inventory/reconcile', undefined, b.access)).body;
    expect(r.ok).toBe(false); expect(r.mismatches).toHaveLength(1);
  });
  it('limits batch size', async () => {
    const { b } = await mk();
    expect((await S.call('POST', '/v1/sync/push', { ops: [] }, b.access)).status).toBe(400);
    const many = Array.from({ length: 51 }, (_, i) => ({ opId: uuid(), seq: i, kind: 'x', payload: {} }));
    expect((await S.call('POST', '/v1/sync/push', { ops: many }, b.access)).status).toBe(400);
  });
});

describe('license public key bootstrap (no env key)', () => {
  it('refuses licenses until the key is registered, then works; replacing needs an explicit flag', async () => {
    const T = await setup({ envKey: false });
    const admin2 = { 'x-admin-key': 'admin-key' };
    const { token } = await T.mkLicense({}, false);
    expect((await T.call('POST', '/v1/admin/licenses', { token }, undefined, admin2)).body.error.code).toBe('license_key_not_configured');
    expect((await T.call('POST', '/v1/activate', { licenseToken: token, username: 'o', password: 'password1', installId: 'd' })).status).toBe(503);
    expect((await T.call('POST', '/v1/admin/license-key', { publicKey: T.keys.publicKeyRaw })).status).toBe(401);          // needs admin key
    expect((await T.call('POST', '/v1/admin/license-key', { publicKey: 'short' }, undefined, admin2)).status).toBe(400);
    expect((await T.call('POST', '/v1/admin/license-key', { publicKey: T.keys.publicKeyRaw }, undefined, admin2)).status).toBe(200);
    expect((await T.call('POST', '/v1/admin/licenses', { token }, undefined, admin2)).status).toBe(200);
    const other = (await generateKeyPair()).publicKeyRaw;
    expect((await T.call('POST', '/v1/admin/license-key', { publicKey: other }, undefined, admin2)).body.error.code).toBe('key_already_set');
    expect((await T.call('POST', '/v1/admin/license-key', { publicKey: other, replace: true }, undefined, admin2)).status).toBe(200);
    expect((await T.call('POST', '/v1/activate', { licenseToken: token, username: 'o', password: 'password1', installId: 'd' })).body.error.code).toBe('license_bad_signature'); // old licenses no longer verify
  }, 60_000);
});
