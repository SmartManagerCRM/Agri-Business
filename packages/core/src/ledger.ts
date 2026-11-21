import { allocate, type Grams, type Millimes } from './units.js';

export type Strategy = 'FIFO' | 'FEFO';
export type TxType = 'RECEPTION' | 'TRANSFER_IN' | 'TRANSFER_OUT' | 'PROCESS_IN' | 'PROCESS_OUT'
  | 'PACK_IN' | 'PACK_OUT' | 'DISPATCH' | 'LOSS' | 'DAMAGE' | 'ADJUSTMENT';

/** One stock position: a bucket identified by dimensions. */
export interface Bucket {
  key: string;                 // product|variety|grade|lot|location|crate
  lotId: string; productId: string; grade: string; locationId: string; crateId?: string;
  receivedAt: number;          // epoch ms – FIFO order
  deadline?: number;           // epoch ms – FEFO order (recommended storage deadline)
  qty: Grams;                  // never negative
  costTotal: Millimes;         // total carried cost of qty
}
export interface LedgerEntry {
  id: string; txId: string; type: TxType; bucketKey: string; lotId: string;
  deltaQty: Grams; deltaCost: Millimes; at: number;
}

export class InsufficientStockError extends Error {
  constructor(public requested: Grams, public available: Grams) {
    super(`insufficient stock: requested ${requested} g, available ${available} g`);
  }
}
export class DuplicateTransactionError extends Error {
  constructor(public txId: string) { super(`transaction ${txId} already applied`); }
}

/**
 * In-memory reference implementation of the append-only inventory ledger. The PostgreSQL
 * implementation enforces the same rules with row locks + CHECK(qty >= 0); both are
 * tested against the same scenarios so offline previews and server agree.
 * Balances are ONLY changed by appending entries – there is no setter.
 */
export class Ledger {
  private buckets = new Map<string, Bucket>();
  private entries: LedgerEntry[] = [];
  private seenTx = new Set<string>();
  private seq = 0;

  get history(): readonly LedgerEntry[] { return this.entries; }
  balance(key: string): Grams { return this.buckets.get(key)?.qty ?? 0; }
  bucket(key: string): Readonly<Bucket> | undefined { return this.buckets.get(key); }
  totalQty(filter: (b: Bucket) => boolean = () => true): Grams {
    let t = 0; for (const b of this.buckets.values()) if (filter(b)) t += b.qty; return t;
  }
  totalCost(filter: (b: Bucket) => boolean = () => true): Millimes {
    let t = 0; for (const b of this.buckets.values()) if (filter(b)) t += b.costTotal; return t;
  }

  /** Add stock (reception, transfer-in, process/pack output, positive adjustment). */
  receive(txId: string, type: TxType, b: Omit<Bucket, 'qty' | 'costTotal'>, qty: Grams, cost: Millimes, at = Date.now()) {
    this.guard(txId);
    if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer (grams)');
    const cur = this.buckets.get(b.key) ?? { ...b, qty: 0, costTotal: 0 };
    cur.qty += qty; cur.costTotal += cost;
    this.buckets.set(b.key, cur);
    this.push(txId, type, b.key, b.lotId, qty, cost, at);
  }

  /** Remove an exact amount from one bucket. Throws instead of going negative. */
  remove(txId: string, type: TxType, key: string, qty: Grams, at = Date.now()): { qty: Grams; cost: Millimes } {
    this.guard(txId);
    if (!Number.isInteger(qty) || qty <= 0) throw new RangeError('qty must be a positive integer (grams)');
    const b = this.buckets.get(key);
    const avail = b?.qty ?? 0;
    if (!b || avail < qty) throw new InsufficientStockError(qty, avail);
    const cost = qty === b.qty ? b.costTotal : Math.round((b.costTotal * qty) / b.qty); // weighted average, exact on full drain
    b.qty -= qty; b.costTotal -= cost;
    this.push(txId, type, key, b.lotId, -qty, -cost, at);
    return { qty, cost };
  }

  /**
   * Allocate `qty` across matching buckets using FIFO or FEFO and remove it atomically:
   * validation happens before any mutation, so a failure leaves the ledger untouched.
   */
  withdraw(txId: string, type: TxType, qty: Grams, strategy: Strategy,
           filter: (b: Bucket) => boolean, at = Date.now()): { key: string; qty: Grams; cost: Millimes }[] {
    this.guard(txId);
    const cands = [...this.buckets.values()].filter((b) => b.qty > 0 && filter(b)).sort((a, b) =>
      strategy === 'FEFO'
        ? (a.deadline ?? Infinity) - (b.deadline ?? Infinity) || a.receivedAt - b.receivedAt
        : a.receivedAt - b.receivedAt);
    const avail = cands.reduce((s, b) => s + b.qty, 0);
    if (avail < qty) throw new InsufficientStockError(qty, avail);
    const plan: { key: string; qty: Grams }[] = [];
    let need = qty;
    for (const c of cands) { if (need <= 0) break; const take = Math.min(c.qty, need); plan.push({ key: c.key, qty: take }); need -= take; }
    // single txId covers every leg → apply legs without re-guarding
    this.seenTx.add(txId);
    return plan.map((p) => {
      const b = this.buckets.get(p.key)!;
      const cost = p.qty === b.qty ? b.costTotal : Math.round((b.costTotal * p.qty) / b.qty);
      b.qty -= p.qty; b.costTotal -= cost;
      this.push(txId, type, p.key, b.lotId, -p.qty, -cost, at);
      return { key: p.key, qty: p.qty, cost };
    });
  }

  /** Re-derive every balance from the entries and compare (reconciliation). */
  verifyIntegrity(): { ok: boolean; mismatches: string[] } {
    const qty = new Map<string, number>(), cost = new Map<string, number>();
    for (const e of this.entries) {
      qty.set(e.bucketKey, (qty.get(e.bucketKey) ?? 0) + e.deltaQty);
      cost.set(e.bucketKey, (cost.get(e.bucketKey) ?? 0) + e.deltaCost);
    }
    const mismatches: string[] = [];
    for (const [k, b] of this.buckets) {
      if (b.qty !== (qty.get(k) ?? 0) || b.costTotal !== (cost.get(k) ?? 0)) mismatches.push(k);
      if (b.qty < 0) mismatches.push(`${k}:negative`);
    }
    return { ok: mismatches.length === 0, mismatches };
  }

  private guard(txId: string) {
    if (this.seenTx.has(txId)) throw new DuplicateTransactionError(txId);
    this.seenTx.add(txId);
  }
  private push(txId: string, type: TxType, key: string, lotId: string, dq: number, dc: number, at: number) {
    this.entries.push({ id: `e${++this.seq}`, txId, type, bucketKey: key, lotId, deltaQty: dq, deltaCost: dc, at });
  }
}

/** Processing: input drains → outputs + loss. Cost lands on sellable outputs only. */
export function planProcessing(inputQty: Grams, inputCost: Millimes, outputs: Grams[], loss: Grams) {
  const outSum = outputs.reduce((a, b) => a + b, 0);
  if (outSum + loss !== inputQty) throw new RangeError('outputs + loss must equal input quantity');
  return { outputCosts: allocate(inputCost, outputs), loss };
}
