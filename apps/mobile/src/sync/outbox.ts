import { backoffMs, type OpResult, type SyncOp, type SyncStatus } from '@smartmanager/core';

export interface OutboxRow { op: SyncOp; status: SyncStatus; attempts: number; nextAttemptAt: number; lastError?: string; result?: OpResult }
/** Storage-agnostic so the same engine runs on SQLite (device) and memory (tests). */
export interface OutboxStore {
  insert(row: OutboxRow): Promise<void>;
  due(now: number, limit: number): Promise<OutboxRow[]>;
  update(opId: string, patch: Partial<OutboxRow>): Promise<void>;
  counts(): Promise<Record<SyncStatus, number>>;
  nextSeq(): Promise<number>;
  get(opId: string): Promise<OutboxRow | undefined>;
  list(status?: SyncStatus): Promise<OutboxRow[]>;
  remove(opId: string): Promise<void>;
}
export class MemoryOutbox implements OutboxStore {
  rows = new Map<string, OutboxRow>(); private seq = 0;
  async insert(r: OutboxRow) { this.rows.set(r.op.opId, structuredClone(r)); }
  async due(now: number, limit: number) {
    return [...this.rows.values()].filter((r) => r.status === 'pending' && r.nextAttemptAt <= now).sort((a, b) => a.op.seq - b.op.seq).slice(0, limit).map((r) => structuredClone(r));
  }
  async update(id: string, p: Partial<OutboxRow>) { Object.assign(this.rows.get(id)!, p); }
  async counts() { const c = { local: 0, pending: 0, confirmed: 0, failed: 0 }; for (const r of this.rows.values()) c[r.status]++; return c; }
  async nextSeq() { return ++this.seq; }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : undefined; }
  async list(status?: SyncStatus) { return [...this.rows.values()].filter((r) => !status || r.status === status).sort((a, b) => a.op.seq - b.op.seq).map((r) => structuredClone(r)); }
  async remove(id: string) { this.rows.delete(id); }
}

/** Record a business operation on-device FIRST. It is only "pending" (not committed) until the server confirms it. */
export async function enqueue(store: OutboxStore, deviceId: string, kind: string, payload: Record<string, unknown>, now = Date.now(), opId = crypto.randomUUID()): Promise<string> {
  const op: SyncOp = { opId, deviceId, seq: await store.nextSeq(), kind, payload, createdAt: now };
  await store.insert({ op, status: 'pending', attempts: 0, nextAttemptAt: 0 });
  return opId;
}

export type Transport = (ops: SyncOp[]) => Promise<OpResult[]>;
export interface FlushReport { sent: number; confirmed: number; failed: number; transportError?: string }

/**
 * One synchronisation pass. Server verdicts are final:
 *  confirmed/duplicate → confirmed (duplicate means an earlier attempt already landed – safe)
 *  conflict/rejected   → failed, surfaced to the user, never silently retried or overwritten
 * Only transport errors are retried, with exponential backoff, ops stay in order.
 */
export async function flush(store: OutboxStore, send: Transport, now = Date.now(), batch = 50): Promise<FlushReport> {
  const rows = await store.due(now, batch);
  if (!rows.length) return { sent: 0, confirmed: 0, failed: 0 };
  let results: OpResult[];
  try { results = await send(rows.map((r) => r.op)); }
  catch (e: any) {
    for (const r of rows) await store.update(r.op.opId, { attempts: r.attempts + 1, nextAttemptAt: now + backoffMs(r.attempts + 1), lastError: String(e?.message ?? e) });
    return { sent: rows.length, confirmed: 0, failed: 0, transportError: String(e?.message ?? e) };
  }
  const by = new Map(results.map((x) => [x.opId, x]));
  let confirmed = 0, failed = 0;
  for (const r of rows) {
    const res = by.get(r.op.opId);
    if (!res) { await store.update(r.op.opId, { attempts: r.attempts + 1, nextAttemptAt: now + backoffMs(r.attempts + 1), lastError: 'no result from server' }); continue; }
    if (res.status === 'confirmed' || res.status === 'duplicate') { confirmed++; await store.update(r.op.opId, { status: 'confirmed', result: res }); }
    else { failed++; await store.update(r.op.opId, { status: 'failed', result: res, lastError: `${res.code}: ${res.message}` }); }
  }
  return { sent: rows.length, confirmed, failed };
}
