import { describe, it, expect, beforeAll } from 'vitest';
import { setup, uuid, employee } from './helpers.js';

let S: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => { S = await setup(); }, 60_000);
const push = (tok: string, ops: any[]) => S.call('POST', '/v1/sync/push', { ops }, tok);
let seq = 0; const op = (kind: string, payload: any, opId = uuid()) => ({ opId, deviceId: 'x', seq: ++seq, kind, createdAt: 1, payload });

describe('seeded defaults', () => {
  it('a new business gets grades, pack formats and a crate type', async () => {
    const b = await S.newBusiness({ maxDevices: 5 });
    expect((await S.call('GET', '/v1/grades', undefined, b.access)).body.map((g: any) => g.name)).toEqual(['A', 'B', 'C', 'Rejected']);
    expect((await S.call('GET', '/v1/pack-formats', undefined, b.access)).body.map((f: any) => f.net_g)).toEqual([1000, 2000, 5000, 10000, 15000, 20000]);
    expect((await S.call('GET', '/v1/crate-types', undefined, b.access)).body).toHaveLength(1);
  });
});

describe('generic CRUD', () => {
  it('creates, lists, updates and soft-deletes; validates input; rejects duplicates', async () => {
    const b = await S.newBusiness();
    const r = await S.call('POST', '/v1/suppliers', { name: 'Ben Ali Farms', phone: '+216 71 000 000', payment_terms_days: 30 }, b.access);
    expect(r.status).toBe(201);
    expect((await S.call('GET', '/v1/suppliers', undefined, b.access)).body[0]).toMatchObject({ name: 'Ben Ali Farms', payment_terms_days: 30 });
    expect((await S.call('PATCH', `/v1/suppliers/${r.body.id}`, { phone: '123' }, b.access)).status).toBe(200);
    expect((await S.call('POST', '/v1/suppliers', { phone: '1' }, b.access)).body.error.code).toBe('missing_field');
    expect((await S.call('POST', '/v1/suppliers', { name: 'X', payment_terms_days: -1 }, b.access)).body.error.code).toBe('invalid_value');
    expect((await S.call('POST', '/v1/suppliers', { name: 'X', id: 'bad id!' }, b.access)).body.error.code).toBe('invalid_id');
    expect((await S.call('POST', '/v1/warehouses', { name: 'W1' }, b.access)).status).toBe(201);
    expect((await S.call('POST', '/v1/warehouses', { name: 'W1' }, b.access)).status).toBe(409);
    expect((await S.call('DELETE', `/v1/suppliers/${r.body.id}`, undefined, b.access)).status).toBe(200);
    expect((await S.call('GET', '/v1/suppliers', undefined, b.access)).body).toEqual([]);
    expect((await S.call('DELETE', `/v1/suppliers/${r.body.id}`, undefined, b.access)).status).toBe(404);
  });
  it('tenants cannot read, edit, delete or reference each other\'s records', async () => {
    const A = await S.newBusiness(), B = await S.newBusiness();
    const wh = (await S.call('POST', '/v1/warehouses', { name: 'Main' }, A.access)).body.id;
    expect((await S.call('GET', '/v1/warehouses', undefined, B.access)).body).toEqual([]);
    expect((await S.call('PATCH', `/v1/warehouses/${wh}`, { name: 'Hacked' }, B.access)).status).toBe(404);
    expect((await S.call('DELETE', `/v1/warehouses/${wh}`, undefined, B.access)).status).toBe(404);
    // B tries to hang a cold room under A's warehouse
    const cr = await S.call('POST', '/v1/cold-rooms', { warehouse_id: wh, name: 'Steal' }, B.access);
    expect(cr.status).toBe(400); expect(cr.body.error.code).toBe('invalid_reference');
    expect((await S.call('GET', '/v1/warehouses', undefined, A.access)).body[0].name).toBe('Main');
  });
  it('enforces role permissions, including custom grants', async () => {
    const b = await S.newBusiness({ maxDevices: 10 });
    const op1 = await employee(S, b, 'warehouse_operator'), acc = await employee(S, b, 'accountant'), sales = await employee(S, b, 'sales_manager');
    expect((await S.call('POST', '/v1/suppliers', { name: 'S' }, op1)).status).toBe(403);
    expect((await S.call('POST', '/v1/customers', { name: 'C' }, sales)).status).toBe(201);
    expect((await S.call('POST', '/v1/expenses', { category: 'labor', orig_amount_millimes: 5000, incurred_at: 1 }, acc)).status).toBe(201);
    expect((await S.call('POST', '/v1/expenses', { category: 'labor', orig_amount_millimes: 5000, incurred_at: 1 }, sales)).status).toBe(403);
    // custom permission added by the owner
    const emps = (await S.call('GET', '/v1/employees', undefined, b.access)).body;
    const opId = emps.find((e: any) => e.role === 'warehouse_operator').id;
    expect((await S.call('PATCH', `/v1/employees/${opId}`, { permissions: ['suppliers.write'] }, b.access)).status).toBe(200);
    expect((await S.call('POST', '/v1/suppliers', { name: 'S' }, op1)).status).toBe(201);
    expect((await S.call('GET', '/v1/employees', undefined, op1)).status).toBe(403);
  });
  it('stores base amounts computed server-side from original amount × rate', async () => {
    const b = await S.newBusiness();
    const r = await S.call('POST', '/v1/expenses', { category: 'transport', orig_amount_millimes: 100_000, currency: 'EUR', fx_rate: 3.4, incurred_at: 5, amount_millimes: 1 }, b.access);
    expect(r.status).toBe(201);
    const row = (await S.call('GET', '/v1/expenses', undefined, b.access)).body[0];
    expect(row.amount_millimes).toBe(340_000); expect(row.currency).toBe('EUR');
    expect((await S.call('POST', '/v1/expenses', { category: 'transport', orig_amount_millimes: 1, fx_rate: 0, incurred_at: 5 }, b.access)).status).toBe(400);
    expect((await S.call('POST', '/v1/expenses', { category: 'bogus', orig_amount_millimes: 1, incurred_at: 5 }, b.access)).status).toBe(400);
  });
  it('a temperature reading updates the cold room; older readings do not overwrite newer ones', async () => {
    const b = await S.newBusiness();
    const wh = (await S.call('POST', '/v1/warehouses', { name: 'W' }, b.access)).body.id;
    const cr = (await S.call('POST', '/v1/cold-rooms', { warehouse_id: wh, name: 'CR1', capacity_g: 50_000_000, temp_min_c: 0, temp_max_c: 4 }, b.access)).body.id;
    await S.call('POST', '/v1/temperature-records', { cold_room_id: cr, temp_c: 2.5, humidity: 85, recorded_at: 2000 }, b.access);
    await S.call('POST', '/v1/temperature-records', { cold_room_id: cr, temp_c: 9, recorded_at: 1000 }, b.access);
    const room = (await S.call('GET', '/v1/cold-rooms', undefined, b.access)).body[0];
    expect(Number(room.current_temp_c)).toBe(2.5);
    expect((await S.call('POST', '/v1/cold-rooms', { warehouse_id: wh, name: 'Bad', temp_min_c: 8, temp_max_c: 2 }, b.access)).body.error.code).toBe('invalid_range');
  });
  it('works offline through sync ops and is idempotent', async () => {
    const b = await S.newBusiness();
    const id = uuid(); const o = op('crud.create', { entity: 'customers', data: { id, name: 'Zitouna SARL', payment_terms_days: 15 } });
    expect((await push(b.access, [o])).body.results[0].status).toBe('confirmed');
    expect((await push(b.access, [o])).body.results[0].status).toBe('duplicate');
    expect((await S.call('GET', '/v1/customers', undefined, b.access)).body).toHaveLength(1);
    expect((await push(b.access, [op('crud.update', { entity: 'customers', id, data: { name: 'Zitouna' } })])).body.results[0].status).toBe('confirmed');
    expect((await push(b.access, [op('crud.create', { entity: 'nope', data: {} })])).body.results[0].code).toBe('unknown_entity');
    expect((await push(b.access, [op('crud.create', { entity: 'customers', data: { id, name: 'Dup' } })])).body.results[0].code).toBe('duplicate');
  });
  it('settings and dashboard shortcuts', async () => {
    const b = await S.newBusiness();
    expect((await S.call('PATCH', '/v1/settings', { default_language: 'ar', allocation_strategy: 'FEFO' }, b.access)).status).toBe(200);
    expect((await S.call('GET', '/v1/settings', undefined, b.access)).body).toMatchObject({ default_language: 'ar', allocation_strategy: 'FEFO' });
    expect((await S.call('PATCH', '/v1/settings', { base_currency: 'XXX' }, b.access)).status).toBe(400);
    await S.call('PUT', '/v1/me/prefs', { shortcuts: ['sales', 'inventory', 5] }, b.access);
    expect((await S.call('GET', '/v1/me/prefs', undefined, b.access)).body.shortcuts).toEqual(['sales', 'inventory']);
  });
});

describe('products and app updates', () => {
  it('products are editable entities with validation, uniqueness per business and archive', async () => {
    const b = await S.newBusiness(); const A = (m: string, p: string, body?: any) => S.call(m, p, body, b.access);
    const r = await A('POST', '/v1/products', { name: 'Pomegranate', sku: 'POM-1', variety: 'Gabsi', storage_type: 'refrigerated', temp_min_c: 2, temp_max_c: 6, max_storage_days: 90 });
    expect(r.status).toBe(201);
    expect((await A('POST', '/v1/products', { name: 'Dup', sku: 'POM-1' })).status).toBe(409);
    expect((await A('POST', '/v1/products', { name: 'Bad', sku: 'B', temp_min_c: 9, temp_max_c: 1 })).body.error.code).toBe('invalid_range');
    expect((await A('POST', '/v1/products', { name: 'Bad', sku: 'B2', storage_type: 'lava' })).body.error.code).toBe('invalid_value');
    expect((await A('PATCH', `/v1/products/${r.body.id}`, { max_storage_days: 60, notes: 'cold chain' })).status).toBe(200);
    expect((await A('GET', '/v1/products')).body[0]).toMatchObject({ name: 'Pomegranate', max_storage_days: 60, variety: 'Gabsi', storage_type: 'refrigerated' });
    expect((await A('DELETE', `/v1/products/${r.body.id}`)).status).toBe(200); expect((await A('GET', '/v1/products')).body).toEqual([]);
    const other = await S.newBusiness(); expect((await S.call('POST', '/v1/products', { name: 'Pomegranate', sku: 'POM-1' }, other.access)).status).toBe(201);
  });
  it('owner publishes the latest app version; apps can check without logging in', async () => {
    const admin2 = { 'x-admin-key': 'admin-key' };
    expect((await S.call('GET', '/v1/app/version')).body).toEqual({ version: null, downloadUrl: null, notes: null });
    expect((await S.call('POST', '/v1/admin/app-version', { version: '1.2.3', downloadUrl: 'https://example.com/a.apk' })).status).toBe(401);
    expect((await S.call('POST', '/v1/admin/app-version', { version: 'v1', downloadUrl: 'https://example.com/a.apk' }, undefined, admin2)).body.error.code).toBe('invalid_version');
    expect((await S.call('POST', '/v1/admin/app-version', { version: '1.2.3', downloadUrl: 'http://example.com/a.apk' }, undefined, admin2)).body.error.code).toBe('invalid_url');
    expect((await S.call('POST', '/v1/admin/app-version', { version: '1.2.3', downloadUrl: 'https://example.com/a.apk', notes: 'Crate printing fixes' }, undefined, admin2)).status).toBe(200);
    expect((await S.call('GET', '/v1/app/version')).body).toEqual({ version: '1.2.3', downloadUrl: 'https://example.com/a.apk', notes: 'Crate printing fixes' });
  });
});
