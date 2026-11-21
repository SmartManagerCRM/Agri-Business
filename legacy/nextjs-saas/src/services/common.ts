import { and, desc, eq, lte, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { auditLogs, exchangeRates, sequences, tenants } from "@/db/schema";

export type Ctx = { tenantId: string; userId: string | null; userName?: string | null; ip?: string | null };

/** Business-rule violation that is safe to show to the user. */
export class BizError extends Error {
  constructor(message: string) { super(message); this.name = "BizError"; }
}

export async function nextSequence(tx: Tx, ctx: Ctx, prefix: string, opts: { pad?: number; yearly?: boolean } = {}): Promise<string> {
  const year = new Date().getUTCFullYear();
  const key = opts.yearly === false ? prefix : `${prefix}-${year}`;
  const [row] = await tx.insert(sequences).values({ tenantId: ctx.tenantId, key, value: 1 })
    .onConflictDoUpdate({ target: [sequences.tenantId, sequences.key], set: { value: sql`${sequences.value} + 1` } })
    .returning({ value: sequences.value });
  return `${key}-${String(row.value).padStart(opts.pad ?? 6, "0")}`;
}

export async function audit(tx: Tx, ctx: Ctx, action: string, entity: string, entityId?: string | null, before?: unknown, after?: unknown) {
  await tx.insert(auditLogs).values({
    tenantId: ctx.tenantId, userId: ctx.userId, userName: ctx.userName ?? null, action, entity, entityId: entityId ?? null,
    before: before === undefined ? null : (before as object), after: after === undefined ? null : (after as object), ip: ctx.ip ?? null,
  });
}

export async function getTenant(tx: Tx, ctx: Ctx) {
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, ctx.tenantId));
  if (!t) throw new BizError("Tenant not found");
  return t;
}

/**
 * Resolve rate-to-base for a currency. Explicit rate wins; otherwise latest configured rate on/before date.
 * Never silently invents a rate.
 */
export async function resolveFx(tx: Tx, ctx: Ctx, currency: string, base: string, explicit?: number | null, date?: string): Promise<number> {
  if (currency === base) return 1;
  if (explicit && explicit > 0) return explicit;
  const d = date ?? new Date().toISOString().slice(0, 10);
  const [r] = await tx.select().from(exchangeRates)
    .where(and(eq(exchangeRates.tenantId, ctx.tenantId), eq(exchangeRates.currency, currency), lte(exchangeRates.effectiveDate, d)))
    .orderBy(desc(exchangeRates.effectiveDate), desc(exchangeRates.createdAt)).limit(1);
  if (!r) throw new BizError(`No exchange rate configured for ${currency} → ${base}. Add one in Finance → Exchange rates or enter a rate.`);
  return r.rateToBase;
}

export const pick = <T extends object, K extends keyof T>(o: T, keys: K[]): Pick<T, K> => {
  const out = {} as Pick<T, K>;
  for (const k of keys) out[k] = o[k];
  return out;
};
