import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { verifyLicense, type OpResult, type SyncOp } from '@smartmanager/core';
import type { Db } from './db.js';
import { hashPassword, verifyPassword, signJwt, verifyJwt, sha256, randomToken, timingSafeEqual, type Claims } from './crypto.js';
import { can, type Role } from './permissions.js';
import { OPS } from './ops.js';
import { ENTITIES, createEntity, deleteEntity, listEntity, updateEntity } from './crud.js';
import { privacyHtml } from './privacy.js';
import { registerReads } from './reads.js';
import { registerAnalytics } from './analytics-routes.js';
import { BusinessError, reconcile, type Actor } from './inventory.js';

export interface Env { JWT_SECRET: string; LICENSE_PUBLIC_KEY?: string; ADMIN_API_KEY: string }
export interface Deps { db: Db; env: Env; now?: () => number }
type Auth = { claims: Claims; perms: string[]; role: Role; actor: Actor };

const ACCESS_MS = 15 * 60_000, REFRESH_MS = 30 * 86_400_000, MAX_FAILS = 5, LOCK_MS = 15 * 60_000;
const MAX_OPS = 50; // keeps one request inside Workers' 50-subrequest / 10ms-CPU free limits

export function createApp({ db, env, now = Date.now }: Deps) {
  const app = new Hono<{ Variables: { auth: Auth } }>();
  const err = (c: Context, status: number, code: string, message = code) => c.json({ error: { code, message } }, status as any);

  /** License PUBLIC key: from env if set, otherwise from platform_settings (set once via the admin API). */
  let cachedKey = '';
  async function pubKey(): Promise<string> {
    if (env.LICENSE_PUBLIC_KEY) return env.LICENSE_PUBLIC_KEY;
    if (!cachedKey) cachedKey = (await db.query("SELECT value FROM platform_settings WHERE key='license_public_key'"))[0]?.value ?? '';
    return cachedKey;
  }
  async function audit(businessId: string | null, userId: string | null, action: string, detail: object = {}) {
    await db.query('INSERT INTO audit_logs (business_id,user_id,action,detail,at) VALUES ($1,$2,$3,$4,$5)', [businessId, userId, action, JSON.stringify(detail), now()]);
  }
  const isFail = (s: unknown): s is { code: string } => typeof s === 'object' && s !== null && 'code' in s;
  /** Issues tokens and registers/validates the device. Returns an error tuple instead of throwing. */
  async function startSession(user: any, installId: string, deviceName: string) {
    const lic = (await db.query(`SELECT license_id, status, expires_at::float8 exp, max_devices FROM licenses WHERE business_id=$1 AND status<>'revoked' ORDER BY issued_at DESC LIMIT 1`, [user.business_id]))[0];
    if (!lic) return { code: 'license_revoked' as const };
    if (lic.exp !== null && now() > lic.exp) return { code: 'license_expired' as const };
    let dev = (await db.query('SELECT id, revoked FROM devices WHERE business_id=$1 AND install_id=$2', [user.business_id, installId]))[0];
    if (dev?.revoked) return { code: 'device_revoked' as const };
    if (!dev) {
      const cnt = Number((await db.query('SELECT count(*) c FROM devices WHERE business_id=$1 AND NOT revoked', [user.business_id]))[0].c);
      if (cnt >= lic.max_devices) return { code: 'device_limit' as const };
      dev = { id: crypto.randomUUID() };
      await db.query('INSERT INTO devices (id,business_id,install_id,name,registered_at) VALUES ($1,$2,$3,$4,$5)', [dev.id, user.business_id, installId, deviceName, now()]);
    }
    await db.query('UPDATE devices SET last_seen_at=$2 WHERE id=$1', [dev.id, now()]);
    const refresh = randomToken();
    await db.query('INSERT INTO refresh_tokens (token_hash,business_id,user_id,device_id,expires_at) VALUES ($1,$2,$3,$4,$5)', [await sha256(refresh), user.business_id, user.id, dev.id, now() + REFRESH_MS]);
    const accessToken = await signJwt({ uid: user.id, bid: user.business_id, did: dev.id, role: user.role, exp: now() + ACCESS_MS }, env.JWT_SECRET);
    return { accessToken, refreshToken: refresh, expiresIn: ACCESS_MS, user: { id: user.id, username: user.username, role: user.role, businessId: user.business_id } };
  }

  // Capacitor WebView origins, local dev, and file:// pages (Origin "null", used by the offline license tool). The API is token-authenticated, not cookie-based, so CORS is not an auth boundary.
  app.use('*', cors({ origin: (o) => (o === 'null' || /^(https?|capacitor):\/\/localhost(:\d+)?$/.test(o) ? o : null), allowHeaders: ['content-type', 'authorization', 'x-admin-key'], maxAge: 600 }));

  app.get('/health', (c) => c.json({ ok: true }));
  app.get('/privacy', (c) => { const h = privacyHtml(); return h ? c.html(h) : c.notFound(); });

  // ---- Platform-owner endpoints (license generator / admin portal). Guarded by a secret, not a user. ----
  const adminOnly = async (c: Context, next: () => Promise<void>) => {
    const k = c.req.header('x-admin-key') ?? '';
    if (!env.ADMIN_API_KEY || !timingSafeEqual(k, env.ADMIN_API_KEY)) return err(c, 401, 'unauthorized');
    await next();
  };
  app.post('/v1/admin/licenses', adminOnly, async (c) => {
    const { token } = await c.req.json();
    const key = await pubKey(); if (!key) return err(c, 503, 'license_key_not_configured', 'set the license public key first');
    const v = await verifyLicense(String(token), key, now());
    if (!v.ok && v.reason !== 'expired' && v.reason !== 'not_yet_valid') return err(c, 400, v.reason); // signature must be genuine
    const p = (v as any).payload ?? JSON.parse(atob(String(token).split('.')[0].replace(/-/g, '+').replace(/_/g, '/')));
    await db.query(`INSERT INTO licenses (license_id,license_key,business_id,business_name,type,expires_at,max_devices,modules,token,issued_at)
                    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (license_id) DO NOTHING`,
      [p.licenseId, p.licenseKey, p.businessId, p.businessName, p.type, p.expiresAt, p.maxDevices, p.modules, token, p.issuedAt]);
    await audit(p.businessId, null, 'license.registered', { licenseId: p.licenseId });
    return c.json({ ok: true, licenseId: p.licenseId });
  });
  // One-time trust-root setup. Replacing an existing key invalidates every issued license, so it needs an explicit flag.
  app.post('/v1/admin/license-key', adminOnly, async (c) => {
    const { publicKey, replace } = await c.req.json().catch(() => ({} as any));
    if (typeof publicKey !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(publicKey)) return err(c, 400, 'invalid_public_key', 'expected a 32-byte Ed25519 key, base64url');
    const cur = await pubKey();
    if (cur && cur !== publicKey && replace !== true) return err(c, 409, 'key_already_set', 'pass replace:true to replace (invalidates all issued licenses)');
    await db.query(`INSERT INTO platform_settings (key,value,set_at) VALUES ('license_public_key',$1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, set_at=EXCLUDED.set_at`, [publicKey, now()]);
    cachedKey = publicKey; await audit(null, null, 'license_key.set', { replaced: !!cur && cur !== publicKey });
    return c.json({ ok: true });
  });
  app.post('/v1/admin/licenses/:id/revoke', adminOnly, async (c) => {
    const r = await db.query(`UPDATE licenses SET status='revoked', revoked_at=$2 WHERE license_id=$1 RETURNING business_id`, [c.req.param('id'), now()]);
    if (!r.length) return err(c, 404, 'not_found');
    await audit(r[0].business_id, null, 'license.revoked', { licenseId: c.req.param('id') });
    return c.json({ ok: true });
  });

  // ---- App updates: the owner publishes the latest APK version/link; every app can ask (no login needed, nothing sensitive). ----
  const semver = (v: string) => /^\d+\.\d+\.\d+$/.test(v);
  app.get('/v1/app/version', async (c) => {
    const rows = await db.query(`SELECT key, value FROM platform_settings WHERE key IN ('app_latest_version','app_download_url','app_notes')`);
    const m = Object.fromEntries(rows.map((r: any) => [r.key, r.value]));
    return c.json({ version: m.app_latest_version ?? null, downloadUrl: m.app_download_url ?? null, notes: m.app_notes ?? null });
  });
  app.post('/v1/admin/app-version', adminOnly, async (c) => {
    const { version, downloadUrl, notes } = await c.req.json().catch(() => ({} as any));
    if (!semver(String(version ?? ''))) return err(c, 400, 'invalid_version', 'version must look like 1.2.3');
    if (!/^https:\/\/\S+$/.test(String(downloadUrl ?? ''))) return err(c, 400, 'invalid_url', 'downloadUrl must be an https link');
    for (const [k, v] of [['app_latest_version', version], ['app_download_url', downloadUrl], ['app_notes', String(notes ?? '').slice(0, 500)]])
      await db.query(`INSERT INTO platform_settings (key,value,set_at) VALUES ($1,$2,$3) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, set_at=EXCLUDED.set_at`, [k, v, now()]);
    await audit(null, null, 'app_version.published', { version }); return c.json({ ok: true });
  });

  // ---- First activation: license + owner account ----
  app.post('/v1/activate', async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const { licenseToken, username, password, fullName, installId, deviceName } = b;
    if (!licenseToken || !username || !password || !installId) return err(c, 400, 'missing_fields');
    if (String(password).length < 8) return err(c, 400, 'weak_password', 'password must be at least 8 characters');
    const key = await pubKey(); if (!key) return err(c, 503, 'license_key_not_configured');
    const v = await verifyLicense(String(licenseToken), key, now());
    if (!v.ok) return err(c, 403, `license_${v.reason}`);
    const p = v.payload;
    const lic = (await db.query('SELECT status FROM licenses WHERE license_id=$1', [p.licenseId]))[0];
    if (!lic) return err(c, 404, 'license_unknown', 'license has not been registered by SmartManager');
    if (lic.status === 'revoked') return err(c, 403, 'license_revoked');
    if (lic.status === 'active') return err(c, 409, 'already_activated', 'business already activated – sign in instead');
    const userId = crypto.randomUUID(); const hash = await hashPassword(String(password));
    try {
      await db.transaction(async (tx) => {
        // status flip is the activation lock: a concurrent second activation updates 0 rows
        const u = await tx.query(`UPDATE licenses SET status='active', activated_at=$2 WHERE license_id=$1 AND status='issued' RETURNING 1`, [p.licenseId, now()]);
        if (!u.length) throw new BusinessError('already_activated', 'already activated');
        await tx.query('INSERT INTO businesses (id,name,created_at) VALUES ($1,$2,$3)', [p.businessId, p.businessName, now()]);
        await tx.query(`INSERT INTO users (id,business_id,username,password_hash,full_name,role,created_at) VALUES ($1,$2,$3,$4,$5,'owner',$6)`,
          [userId, p.businessId, String(username).toLowerCase(), hash, fullName ?? '', now()]);
        // sensible defaults so a new business can work immediately (all editable)
        for (const [i, [name, sellable]] of ([['A', true], ['B', true], ['C', true], ['Rejected', false]] as [string, boolean][]).entries())
          await tx.query('INSERT INTO grades (id,business_id,name,rank,sellable) VALUES ($1,$2,$3,$4,$5)', [crypto.randomUUID(), p.businessId, name, i, sellable]);
        for (const kg of [1, 2, 5, 10, 15, 20])
          await tx.query('INSERT INTO pack_formats (id,business_id,name,net_g) VALUES ($1,$2,$3,$4)', [crypto.randomUUID(), p.businessId, `${kg} kg`, kg * 1000]);
        await tx.query('INSERT INTO crate_types (id,business_id,name,max_g,tare_g) VALUES ($1,$2,$3,$4,$5)', [crypto.randomUUID(), p.businessId, 'Standard 25 kg', 25000, 1800]);
      });
    } catch (e) {
      if (e instanceof BusinessError) return err(c, 409, 'already_activated', 'business already activated – sign in instead');
      throw e;
    }
    await audit(p.businessId, userId, 'business.activated', { licenseId: p.licenseId });
    const s = await startSession({ id: userId, business_id: p.businessId, username: String(username).toLowerCase(), role: 'owner' }, installId, deviceName ?? '');
    return isFail(s) ? err(c, 403, s.code) : c.json({ ...s, businessName: p.businessName, license: { type: p.type, expiresAt: p.expiresAt, maxDevices: p.maxDevices, modules: p.modules } }, 201);
  });

  app.post('/v1/login', async (c) => {
    const { businessId, username, password, installId, deviceName } = await c.req.json().catch(() => ({} as any));
    if (!businessId || !username || !password || !installId) return err(c, 400, 'missing_fields');
    const u = (await db.query(`SELECT *, locked_until::float8 lu FROM users WHERE business_id=$1 AND username=$2`, [businessId, String(username).toLowerCase()]))[0];
    if (!u) { await hashPassword('x'); return err(c, 401, 'invalid_credentials'); } // equalise timing
    if (u.lu && u.lu > now()) return err(c, 429, 'locked', 'too many attempts, try later');
    if (!(await verifyPassword(String(password), u.password_hash))) {
      const fails = u.failed_logins + 1;
      await db.query('UPDATE users SET failed_logins=$2, locked_until=$3 WHERE id=$1', [u.id, fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now() + LOCK_MS : null]);
      await audit(u.business_id, u.id, 'login.failed');
      return err(c, 401, 'invalid_credentials');
    }
    if (u.suspended) return err(c, 403, 'user_suspended');
    await db.query('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
    const s = await startSession(u, installId, deviceName ?? '');
    return isFail(s) ? err(c, 403, s.code) : c.json(s);
  });

  app.post('/v1/refresh', async (c) => {
    const { refreshToken } = await c.req.json().catch(() => ({} as any));
    if (!refreshToken) return err(c, 400, 'missing_fields');
    const h = await sha256(String(refreshToken));
    // rotation: a token can be consumed exactly once; reuse = theft signal → revoke the whole family for that device
    const row = (await db.query(`UPDATE refresh_tokens SET used=true WHERE token_hash=$1 AND NOT used AND expires_at>$2 RETURNING user_id, device_id`, [h, now()]))[0];
    if (!row) {
      const reused = (await db.query('SELECT device_id FROM refresh_tokens WHERE token_hash=$1', [h]))[0];
      if (reused) await db.query('UPDATE refresh_tokens SET used=true WHERE device_id=$1', [reused.device_id]);
      return err(c, 401, 'invalid_refresh');
    }
    const u = (await db.query('SELECT * FROM users WHERE id=$1', [row.user_id]))[0];
    const d = (await db.query('SELECT install_id, name FROM devices WHERE id=$1 AND NOT revoked', [row.device_id]))[0];
    if (!u || u.suspended || !d) return err(c, 403, 'access_revoked');
    const s = await startSession(u, d.install_id, d.name);
    return isFail(s) ? err(c, 403, s.code) : c.json(s);
  });

  // ---- Authenticated area ----
  app.use('/v1/*', async (c, next) => {
    const p = c.req.path;
    if (p === '/v1/login' || p === '/v1/activate' || p === '/v1/refresh' || p === '/v1/app/version' || p.startsWith('/v1/admin/')) return next();
    const t = (c.req.header('authorization') ?? '').replace(/^Bearer /i, '');
    const claims = t ? await verifyJwt(t, env.JWT_SECRET, now()) : null;
    if (!claims) return err(c, 401, 'unauthorized');
    // Live checks every request: suspension, device revocation and license state take effect immediately.
    const r = (await db.query(`SELECT u.role, u.permissions, u.suspended, d.revoked,
        (SELECT status FROM licenses l WHERE l.business_id=u.business_id AND l.status<>'revoked' ORDER BY issued_at DESC LIMIT 1) lic,
        (SELECT expires_at::float8 FROM licenses l WHERE l.business_id=u.business_id AND l.status<>'revoked' ORDER BY issued_at DESC LIMIT 1) exp
        FROM users u JOIN devices d ON d.id=$3 AND d.business_id=u.business_id WHERE u.id=$1 AND u.business_id=$2`, [claims.uid, claims.bid, claims.did]))[0];
    if (!r || r.suspended || r.revoked) return err(c, 403, 'access_revoked');
    if (!r.lic) return err(c, 403, 'license_revoked');
    if (r.exp !== null && now() > r.exp) return err(c, 403, 'license_expired');
    // business id comes ONLY from the verified token, never from the request body/query
    c.set('auth', { claims, perms: r.permissions, role: r.role, actor: { businessId: claims.bid, userId: claims.uid, deviceId: claims.did } });
    await next();
  });
  const need = (perm: string) => async (c: Context, next: () => Promise<void>) => {
    const a = c.get('auth') as Auth; if (!can(a.role, a.perms, perm)) return err(c, 403, 'forbidden', `missing permission ${perm}`); await next();
  };


  // ---- helpers for business routes ----
  const STATUS: Record<string, number> = { not_found: 404, duplicate: 409, forbidden: 403, insufficient_stock: 409, unknown_lot: 409, already_exists: 409, in_use: 409, stock_already_used: 409, has_receptions: 409, has_invoice: 409 };
  /** Run a handler in one transaction; business errors become clean 4xx JSON instead of 500s. */
  async function tx<T>(c: Context, fn: (t: import('./db.js').Tx, a: Actor) => Promise<T>, okStatus = 200) {
    const a = (c.get('auth') as Auth).actor;
    try { return c.json(await db.transaction((t) => fn(t, a)) as any, okStatus as any); }
    catch (e) { if (e instanceof BusinessError) return err(c, STATUS[e.code] ?? 400, e.code, e.message); throw e; }
  }
  const body = (c: Context) => c.req.json().catch(() => ({} as any));

  // ---- Generic CRUD (REST). Offline clients use the same code via sync ops crud.create/update/delete. ----
  for (const e of ENTITIES) {
    app.get(`/v1/${e.key}`, need(e.read), async (c) => c.json(await listEntity(db, (c.get('auth') as Auth).actor, e)));
    app.post(`/v1/${e.key}`, need(e.write), async (c) => { const b = await body(c); return tx(c, (t, a) => createEntity(t, a, e, b, now()), 201); });
    app.patch(`/v1/${e.key}/:id`, need(e.write), async (c) => { const b = await body(c); return tx(c, (t, a) => updateEntity(t, a, e, String(c.req.param('id')), b)); });
    app.delete(`/v1/${e.key}/:id`, need(e.write), async (c) => tx(c, (t, a) => deleteEntity(t, a, e, String(c.req.param('id')))));
  }

  // ---- Business settings & per-user preferences (dashboard shortcuts) ----
  app.get('/v1/settings', need('settings.read'), async (c) => c.json((await db.query('SELECT id,name,default_language,base_currency,allocation_strategy,alert_days_before FROM businesses WHERE id=$1', [(c.get('auth') as Auth).actor.businessId]))[0]));
  app.patch('/v1/settings', need('settings.write'), async (c) => {
    const b = await body(c); const a = (c.get('auth') as Auth).actor; const sets: string[] = []; const vals: unknown[] = [a.businessId];
    const add = (col: string, v: unknown) => { vals.push(v); sets.push(`${col}=$${vals.length}`); };
    if (b.name !== undefined) { if (!String(b.name).trim()) return err(c, 400, 'invalid_value'); add('name', String(b.name).trim()); }
    if (b.default_language !== undefined) { if (!['ar', 'fr', 'en'].includes(b.default_language)) return err(c, 400, 'invalid_value'); add('default_language', b.default_language); }
    if (b.base_currency !== undefined) { if (!['TND', 'EUR', 'USD', 'SAR', 'GBP'].includes(b.base_currency)) return err(c, 400, 'invalid_value'); add('base_currency', b.base_currency); }
    if (b.allocation_strategy !== undefined) { if (!['FIFO', 'FEFO'].includes(b.allocation_strategy)) return err(c, 400, 'invalid_value'); add('allocation_strategy', b.allocation_strategy); }
    if (b.alert_days_before !== undefined) { const n = Number(b.alert_days_before); if (!Number.isInteger(n) || n < 0 || n > 365) return err(c, 400, 'invalid_value'); add('alert_days_before', n); }
    if (!sets.length) return err(c, 400, 'nothing_to_update');
    await db.query(`UPDATE businesses SET ${sets.join(',')} WHERE id=$1`, vals); await audit(a.businessId, a.userId, 'settings.updated', Object.keys(b));
    return c.json({ ok: true });
  });
  app.get('/v1/me/prefs', async (c) => c.json((await db.query('SELECT prefs FROM users WHERE id=$1 AND business_id=$2', [(c.get('auth') as Auth).actor.userId, (c.get('auth') as Auth).actor.businessId]))[0]?.prefs ?? {}));
  app.put('/v1/me/prefs', async (c) => {
    const b = await body(c); const a = (c.get('auth') as Auth).actor;
    const shortcuts = Array.isArray(b.shortcuts) ? b.shortcuts.filter((x: unknown) => typeof x === 'string').slice(0, 12) : [];
    await db.query('UPDATE users SET prefs=$3 WHERE id=$1 AND business_id=$2', [a.userId, a.businessId, JSON.stringify({ shortcuts })]); return c.json({ ok: true });
  });
  app.get('/v1/employees', need('users.manage'), async (c) =>
    c.json(await db.query('SELECT id,username,full_name,role,permissions,suspended,created_at::float8 created_at FROM users WHERE business_id=$1 AND username NOT LIKE \'%~removed~%\' ORDER BY created_at', [(c.get('auth') as Auth).actor.businessId])));
  app.delete('/v1/employees/:id', need('users.manage'), async (c) => {
    const a = (c.get('auth') as Auth).actor; const id = String(c.req.param('id'));
    const r = await db.query(`UPDATE users SET suspended=true, username=username||'~removed~'||substr(id,1,6), permissions='{}' WHERE id=$1 AND business_id=$2 AND role<>'owner' AND username NOT LIKE '%~removed~%' RETURNING id`, [id, a.businessId]);
    if (!r.length) return err(c, 404, 'not_found');
    await db.query('UPDATE refresh_tokens SET used=true WHERE user_id=$1', [id]); await db.query('UPDATE devices SET revoked=true WHERE business_id=$1 AND id IN (SELECT device_id FROM refresh_tokens WHERE user_id=$2)', [a.businessId, id]).catch(() => {});
    await audit(a.businessId, a.userId, 'employee.removed', { id }); return c.json({ ok: true });
  });
  app.patch('/v1/employees/:id', need('users.manage'), async (c) => {
    const b = await body(c); const a = (c.get('auth') as Auth).actor;
    const roles = ['general_manager', 'warehouse_manager', 'warehouse_operator', 'procurement_officer', 'sales_manager', 'accountant'];
    if (b.role !== undefined && !roles.includes(b.role)) return err(c, 400, 'invalid_role');
    const perms = Array.isArray(b.permissions) ? b.permissions.filter((x: unknown) => typeof x === 'string' && /^[a-z]+\.(\*|[a-z]+)$/.test(x as string)) : undefined;
    const r = await db.query(`UPDATE users SET role=COALESCE($3,role), permissions=COALESCE($4,permissions) WHERE id=$1 AND business_id=$2 AND role<>'owner' RETURNING id`, [c.req.param('id'), a.businessId, b.role ?? null, perms ?? null]);
    if (!r.length) return err(c, 404, 'not_found'); await audit(a.businessId, a.userId, 'employee.updated', { id: c.req.param('id') }); return c.json({ ok: true });
  });

  app.get('/v1/me', (c) => { const a = c.get('auth') as Auth; return c.json({ userId: a.actor.userId, businessId: a.actor.businessId, role: a.role }); });

  app.post('/v1/employees', need('users.manage'), async (c) => {
    const a = c.get('auth') as Auth; const b = await c.req.json();
    if (!b.username || !b.password || String(b.password).length < 8) return err(c, 400, 'invalid_employee');
    const roles = ['general_manager', 'warehouse_manager', 'warehouse_operator', 'procurement_officer', 'sales_manager', 'accountant'];
    if (!roles.includes(b.role)) return err(c, 400, 'invalid_role'); // only one owner per business
    const id = crypto.randomUUID();
    try {
      await db.query(`INSERT INTO users (id,business_id,username,password_hash,full_name,role,permissions,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, a.actor.businessId, String(b.username).toLowerCase(), await hashPassword(String(b.password)), b.fullName ?? '', b.role, b.permissions ?? [], now()]);
    } catch { return err(c, 409, 'username_taken'); }
    await audit(a.actor.businessId, a.actor.userId, 'employee.created', { id, role: b.role });
    return c.json({ id }, 201);
  });
  app.post('/v1/employees/:id/suspend', need('users.manage'), async (c) => {
    const a = c.get('auth') as Auth;
    const r = await db.query(`UPDATE users SET suspended=$3 WHERE id=$1 AND business_id=$2 AND role<>'owner' RETURNING id`, [c.req.param('id'), a.actor.businessId, (await c.req.json().catch(() => ({}))).suspended !== false]);
    return r.length ? c.json({ ok: true }) : err(c, 404, 'not_found');
  });
  app.post('/v1/employees/:id/reset-password', need('users.manage'), async (c) => {
    const a = c.get('auth') as Auth; const { password } = await c.req.json();
    if (String(password ?? '').length < 8) return err(c, 400, 'weak_password');
    const r = await db.query('UPDATE users SET password_hash=$3, failed_logins=0, locked_until=NULL WHERE id=$1 AND business_id=$2 RETURNING id', [c.req.param('id'), a.actor.businessId, await hashPassword(String(password))]);
    if (!r.length) return err(c, 404, 'not_found');
    await db.query('UPDATE refresh_tokens SET used=true WHERE user_id=$1', [c.req.param('id')]);
    await audit(a.actor.businessId, a.actor.userId, 'employee.password_reset', { id: c.req.param('id') });
    return c.json({ ok: true });
  });
  app.get('/v1/devices', need('devices.manage'), async (c) => {
    const a = c.get('auth') as Auth;
    return c.json(await db.query('SELECT id,name,revoked,registered_at::float8 registered_at,last_seen_at::float8 last_seen_at FROM devices WHERE business_id=$1 ORDER BY registered_at', [a.actor.businessId]));
  });
  app.post('/v1/devices/:id/revoke', need('devices.manage'), async (c) => {
    const a = c.get('auth') as Auth;
    const r = await db.query('UPDATE devices SET revoked=true WHERE id=$1 AND business_id=$2 RETURNING id', [c.req.param('id'), a.actor.businessId]);
    if (!r.length) return err(c, 404, 'not_found');
    await db.query('UPDATE refresh_tokens SET used=true WHERE device_id=$1', [c.req.param('id')]);
    await audit(a.actor.businessId, a.actor.userId, 'device.revoked', { id: c.req.param('id') });
    return c.json({ ok: true });
  });

  app.get('/v1/inventory/reconcile', need('stock.read'), async (c) => {
    const a = c.get('auth') as Auth; const bad = await reconcile(db, a.actor.businessId);
    return c.json({ ok: bad.length === 0, mismatches: bad });
  });

  registerReads(app, { db, need, err });
  registerAnalytics(app, { db, need, err, now });

  // ---- Sync: idempotent, server-validated, one transaction per operation ----
  const permOf = (h: { perm: string | ((p: any) => string) }, op: SyncOp) => { try { return typeof h.perm === 'function' ? h.perm(op.payload) : h.perm; } catch { return 'invalid'; } };
  app.post('/v1/sync/push', async (c) => {
    const a = c.get('auth') as Auth; const body = await c.req.json().catch(() => null);
    const ops: SyncOp[] = Array.isArray(body?.ops) ? body.ops : [];
    if (!ops.length || ops.length > MAX_OPS) return err(c, 400, 'invalid_batch', `1..${MAX_OPS} ops per request`);
    const results: OpResult[] = [];
    for (const op of [...ops].sort((x, y) => x.seq - y.seq)) { // preserve device order
      if (typeof op.opId !== 'string' || !op.opId) { results.push({ opId: String(op.opId), status: 'rejected', code: 'invalid_op', message: 'opId required' }); continue; }
      const seen = (await db.query('SELECT 1 FROM sync_ops WHERE business_id=$1 AND op_id=$2', [a.actor.businessId, op.opId]))[0];
      if (seen) { results.push({ opId: op.opId, status: 'duplicate' }); continue; }
      const h = OPS[op.kind];
      let res: OpResult;
      if (!h) res = { opId: op.opId, status: 'rejected', code: 'unknown_kind', message: op.kind };
      else if (!can(a.role, a.perms, permOf(h, op))) res = { opId: op.opId, status: 'rejected', code: 'forbidden', message: permOf(h, op) };
      else {
        try {
          const out = await db.transaction(async (tx) => {
            const r = await h.run(tx, a.actor, op.payload, op.opId, { now });
            await tx.query(`INSERT INTO sync_ops (business_id,op_id,device_id,seq,kind,status,result,received_at) VALUES ($1,$2,$3,$4,$5,'confirmed',$6,$7)`,
              [a.actor.businessId, op.opId, a.actor.deviceId, op.seq, op.kind, JSON.stringify(r), now()]);
            return r;
          });
          res = { ...(out as object), opId: op.opId, status: 'confirmed' } as OpResult; // sync verdict always wins over op output fields
        } catch (e: any) {
          if (e?.code === '23505' && /sync_ops/.test(String(e.constraint ?? e.message))) res = { opId: op.opId, status: 'duplicate' }; // lost a race with a retry
          else if (e instanceof BusinessError) {
            res = e.kind === 'conflict' ? { opId: op.opId, status: 'conflict', code: e.code, message: e.message } : { opId: op.opId, status: 'rejected', code: e.code, message: e.message };
            await db.query(`INSERT INTO sync_ops (business_id,op_id,device_id,seq,kind,status,result,received_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
              [a.actor.businessId, op.opId, a.actor.deviceId, op.seq, op.kind, res.status, JSON.stringify(res), now()]);
          } else { console.error('sync op failed', e); res = { opId: op.opId, status: 'rejected', code: 'server_error', message: 'internal error' }; }
        }
      }
      results.push(res);
    }
    return c.json({ results, serverTime: now() });
  });

  app.onError((e, c) => { console.error(e); return err(c, 500, 'server_error', 'internal error'); });
  return app;
}
