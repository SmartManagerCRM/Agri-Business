export interface Tx { query<T = any>(sql: string, params?: unknown[]): Promise<T[]> }
export interface Db extends Tx { transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> }

/** Adapter for node-postgres Client (Cloudflare Hyperdrive → Neon). One client per request. */
export function pgAdapter(client: { query(sql: string, params?: unknown[]): Promise<{ rows: any[] }> }): Db {
  const q = async (sql: string, params?: unknown[]) => (await client.query(sql, params)).rows;
  return {
    query: q,
    async transaction(fn) {
      await client.query('BEGIN');
      try { const r = await fn({ query: q }); await client.query('COMMIT'); return r; }
      catch (e) { await client.query('ROLLBACK').catch(() => {}); throw e; }
    },
  };
}
