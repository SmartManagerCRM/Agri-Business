import { Pool, type PoolClient } from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "./schema";

export type DB = NodePgDatabase<typeof schema>;
/** A transaction handle scoped to a tenant (RLS active). All business services take this. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const g = globalThis as unknown as { __pool?: Pool };

export function getPool(): Pool {
  if (!g.__pool) {
    g.__pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_MAX ?? 10),
      ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
    g.__pool.on("error", (e) => console.error("[db] pool error", e.message));
  }
  return g.__pool;
}

export function getDb(): DB {
  return drizzle(getPool(), { schema });
}

/** Run `fn` inside a transaction where Postgres RLS restricts every query to `tenantId`. */
export async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error("Invalid tenant id");
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

/** Platform-level access (super admin, auth lookups, cron). Bypasses RLS: use sparingly and never with user-supplied tenant filters omitted. */
export async function withBypass<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.bypass', 'on', true)`);
    return fn(tx);
  });
}

export { schema };
export type { PoolClient };
