import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import type { SyncStatus } from '@smartmanager/core';
import type { OutboxRow, OutboxStore } from './outbox';

/** On-device outbox in SQLite. NOTE: requires a real Android runtime – not exercised by the unit tests (see docs/TESTING.md). */
export async function openOutbox(): Promise<OutboxStore> {
  const sqlite = new SQLiteConnection(CapacitorSQLite);
  const db: SQLiteDBConnection = await sqlite.createConnection('smartmanager', false, 'no-encryption', 1, false);
  await db.open();
  await db.execute(`CREATE TABLE IF NOT EXISTS outbox (
    op_id TEXT PRIMARY KEY, seq INTEGER NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at INTEGER NOT NULL DEFAULT 0, last_error TEXT, op_json TEXT NOT NULL, result_json TEXT);
    CREATE INDEX IF NOT EXISTS outbox_due ON outbox(status, next_attempt_at, seq);`);
  const parse = (r: any): OutboxRow => ({ op: JSON.parse(r.op_json), status: r.status, attempts: r.attempts, nextAttemptAt: r.next_attempt_at, lastError: r.last_error ?? undefined, result: r.result_json ? JSON.parse(r.result_json) : undefined });
  return {
    async insert(r) { await db.run('INSERT INTO outbox (op_id,seq,status,attempts,next_attempt_at,op_json) VALUES (?,?,?,?,?,?)', [r.op.opId, r.op.seq, r.status, r.attempts, r.nextAttemptAt, JSON.stringify(r.op)]); },
    async due(now, limit) { return ((await db.query("SELECT * FROM outbox WHERE status='pending' AND next_attempt_at<=? ORDER BY seq LIMIT ?", [now, limit])).values ?? []).map(parse); },
    async update(id, p) {
      await db.run('UPDATE outbox SET status=COALESCE(?,status), attempts=COALESCE(?,attempts), next_attempt_at=COALESCE(?,next_attempt_at), last_error=COALESCE(?,last_error), result_json=COALESCE(?,result_json) WHERE op_id=?',
        [p.status ?? null, p.attempts ?? null, p.nextAttemptAt ?? null, p.lastError ?? null, p.result ? JSON.stringify(p.result) : null, id]);
    },
    async counts() {
      const c: Record<SyncStatus, number> = { local: 0, pending: 0, confirmed: 0, failed: 0 };
      for (const r of (await db.query('SELECT status, COUNT(*) n FROM outbox GROUP BY status')).values ?? []) c[r.status as SyncStatus] = r.n;
      return c;
    },
    async get(id) { const r = (await db.query('SELECT * FROM outbox WHERE op_id=?', [id])).values?.[0]; return r ? parse(r) : undefined; },
    async list(status) { return ((await db.query(status ? 'SELECT * FROM outbox WHERE status=? ORDER BY seq' : 'SELECT * FROM outbox ORDER BY seq', status ? [status] : [])).values ?? []).map(parse); },
    async remove(id) { await db.run('DELETE FROM outbox WHERE op_id=?', [id]); },
    async nextSeq() { return ((await db.query('SELECT COALESCE(MAX(seq),0)+1 AS n FROM outbox')).values?.[0]?.n as number) ?? 1; },
  };
}
