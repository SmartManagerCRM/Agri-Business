import type { SyncStatus } from '@smartmanager/core';
import type { OutboxRow, OutboxStore } from './outbox';

/** Browser fallback for development/web use. The APK uses the SQLite store instead. */
export class LocalStorageOutbox implements OutboxStore {
  private key = 'sm:outbox:v1';
  private read(): OutboxRow[] { try { return JSON.parse(localStorage.getItem(this.key) ?? '[]'); } catch { return []; } }
  private write(rows: OutboxRow[]) { try { localStorage.setItem(this.key, JSON.stringify(rows)); } catch { /* quota */ } }
  async insert(r: OutboxRow) { this.write([...this.read(), r]); }
  async due(now: number, limit: number) { return this.read().filter((r) => r.status === 'pending' && r.nextAttemptAt <= now).sort((a, b) => a.op.seq - b.op.seq).slice(0, limit); }
  async update(id: string, p: Partial<OutboxRow>) { this.write(this.read().map((r) => (r.op.opId === id ? { ...r, ...p } : r))); }
  async counts() { const c: Record<SyncStatus, number> = { local: 0, pending: 0, confirmed: 0, failed: 0 }; for (const r of this.read()) c[r.status]++; return c; }
  async nextSeq() { return this.read().reduce((m, r) => Math.max(m, r.op.seq), 0) + 1; }
  async get(id: string) { return this.read().find((r) => r.op.opId === id); }
  async list(status?: SyncStatus) { return this.read().filter((r) => !status || r.status === status); }
  async remove(id: string) { this.write(this.read().filter((r) => r.op.opId !== id)); }
}
