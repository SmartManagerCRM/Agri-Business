/** Applies apps/api/migrations/*.sql in order, once each, each in its own transaction.
 *  Usage: DATABASE_URL=postgres://… npx tsx scripts/migrate.ts   (use Neon's DIRECT, non-pooled URL for migrations) */
import { Client } from 'pg';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const url = process.env.DATABASE_URL; if (!url) { console.error('DATABASE_URL required'); process.exit(1); }
const c = new Client({ connectionString: url }); await c.connect();
await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
const dir = new URL('../migrations/', import.meta.url).pathname;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
  if ((await c.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f])).rowCount) { console.log(`skip  ${f}`); continue; }
  try { await c.query('BEGIN'); await c.query(readFileSync(join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]); await c.query('COMMIT'); console.log(`apply ${f}`); }
  catch (e: any) { await c.query('ROLLBACK'); console.error(`FAILED ${f}: ${e.message}`); process.exit(1); }
}
await c.end();
