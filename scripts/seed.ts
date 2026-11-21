import "dotenv/config";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, sql } from "drizzle-orm";
import { ensureDefaultPlans, hashPassword, validatePassword } from "../src/services/tenants";
import { users } from "../src/db/schema";

/** Creates the default plans and the platform Super Admin (from SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD). No demo data. */
async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  const pool = new Pool({ connectionString: url });
  const db = drizzle(pool);
  await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.bypass', 'on', true)`);
    await ensureDefaultPlans(tx as never);
    const email = (process.env.SUPERADMIN_EMAIL ?? "").toLowerCase(), password = process.env.SUPERADMIN_PASSWORD ?? "";
    if (!email || !password) { console.log("SUPERADMIN_EMAIL / SUPERADMIN_PASSWORD not set: skipping super admin creation"); return; }
    validatePassword(password);
    const [ex] = await tx.select().from(users).where(eq(users.email, email));
    if (ex) { console.log("super admin already exists"); return; }
    await tx.insert(users).values({ email, name: "Platform Owner", passwordHash: await hashPassword(password), isSuperAdmin: true, roleKey: "superadmin", tenantId: null });
    console.log("super admin created:", email);
  });
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
