import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

export default async function setup() {
  const url = process.env.TEST_MIGRATION_DATABASE_URL ?? "postgres://smart:smart@localhost:5432/smartmanager_test";
  const pool = new Pool({ connectionString: url });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  for (const q of [
    "GRANT USAGE ON SCHEMA public TO smart_app",
    "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO smart_app",
    "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smart_app",
  ]) await pool.query(q);
  await pool.end();
}
