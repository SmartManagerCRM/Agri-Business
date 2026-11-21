/** Wire format shared by the mobile outbox and the Worker. */
export type SyncStatus = 'local' | 'pending' | 'confirmed' | 'failed';
export interface SyncOp {
  opId: string;            // UUID generated on device – the idempotency key
  deviceId: string;
  seq: number;             // per-device monotonically increasing
  kind: string;            // e.g. 'stock.withdraw', 'crate.load'
  payload: Record<string, unknown>;
  createdAt: number;
  baseVersion?: number;    // entity version the device saw (conflict detection)
}
export type OpResult =
  | { opId: string; status: 'confirmed'; serverVersion?: number }
  | { opId: string; status: 'duplicate' }                          // already applied – safe to mark confirmed
  | { opId: string; status: 'conflict'; code: string; message: string; current?: unknown }
  | { opId: string; status: 'rejected'; code: string; message: string };  // business rule, do not retry

export function backoffMs(attempt: number, base = 2000, cap = 15 * 60_000): number {
  return Math.min(cap, base * 2 ** Math.max(0, attempt - 1));
}
/** Server results are final; only transport-level failures are retried (with backoff). */
