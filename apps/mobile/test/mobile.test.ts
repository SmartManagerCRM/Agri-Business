import { describe, it, expect } from 'vitest';
import en from '../src/i18n/en'; import fr from '../src/i18n/fr'; import ar from '../src/i18n/ar';
import { MemoryOutbox, enqueue, flush } from '../src/sync/outbox';
import type { OpResult } from '@smartmanager/core';

const keys = (o: any, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]);
describe('i18n completeness', () => {
  it('fr and ar define exactly the same keys as en, none empty', () => {
    expect(keys(fr).sort()).toEqual(keys(en).sort()); expect(keys(ar).sort()).toEqual(keys(en).sort());
    for (const dict of [en, fr, ar]) for (const k of keys(dict)) expect(k.split('.').reduce((a: any, s) => a[s], dict as any)).toBeTruthy();
  });
  it('every server error code has a translation', () => {
    for (const c of ['invalid_credentials', 'locked', 'device_limit', 'device_revoked', 'license_expired', 'license_revoked', 'license_unknown', 'license_bad_signature', 'already_activated', 'forbidden'])
      expect((ar.errors as any)[c]).toBeTruthy();
  });
});

describe('offline outbox', () => {
  const ok = (ids: string[], status: OpResult['status'] = 'confirmed'): OpResult[] => ids.map((opId) => ({ opId, status } as OpResult));
  it('keeps ops pending through outages, retries with backoff, then confirms', async () => {
    const s = new MemoryOutbox(); const a = await enqueue(s, 'dev', 'stock.receive', { q: 1 }, 1000);
    expect((await s.counts()).pending).toBe(1);
    const down = await flush(s, async () => { throw new Error('offline'); }, 1000);
    expect(down.transportError).toBeTruthy();
    expect(await s.due(1001, 10)).toHaveLength(0);          // backing off
    const r = await flush(s, async (ops) => ok(ops.map((o) => o.opId)), 1000 + 2000);
    expect(r.confirmed).toBe(1); expect((await s.counts()).confirmed).toBe(1);
    expect(s.rows.get(a)!.attempts).toBe(1);
  });
  it('marks server conflicts/rejections failed and never retries them', async () => {
    const s = new MemoryOutbox(); const a = await enqueue(s, 'dev', 'stock.withdraw', {}, 1);
    await flush(s, async () => [{ opId: a, status: 'conflict', code: 'insufficient_stock', message: 'x' }], 1);
    expect((await s.counts()).failed).toBe(1);
    let called = false; await flush(s, async () => { called = true; return []; }, 1e9);
    expect(called).toBe(false);
  });
  it('treats a duplicate verdict as confirmed (retry after lost response)', async () => {
    const s = new MemoryOutbox(); const a = await enqueue(s, 'dev', 'k', {}, 1);
    await flush(s, async () => ok([a], 'duplicate'), 1);
    expect((await s.counts()).confirmed).toBe(1);
  });
  it('sends in device order and preserves seq', async () => {
    const s = new MemoryOutbox(); for (let i = 0; i < 3; i++) await enqueue(s, 'dev', 'k', { i }, 1);
    let seen: number[] = []; await flush(s, async (ops) => { seen = ops.map((o) => o.seq); return ok(ops.map((o) => o.opId)); }, 1);
    expect(seen).toEqual([1, 2, 3]);
  });
});
