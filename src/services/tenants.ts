import { and, eq, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import type { Tx } from "@/db";
import { grades, packagingFormats, plans, roles, subscriptions, tenants, users, products, platformSettings, crateTypes } from "@/db/schema";
import { BizError } from "./common";
import { DEFAULT_FORMATS, DEFAULT_GRADES, STARTER_PRODUCTS } from "@/lib/catalog";
import { DEFAULT_PLANS, SYSTEM_ROLES } from "@/lib/permissions";

export const hashPassword = (p: string) => bcrypt.hash(p, 11);
export const verifyPassword = (p: string, h: string) => bcrypt.compare(p, h);

export function validatePassword(p: string) {
  if (p.length < 10) throw new BizError("Password must be at least 10 characters");
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new BizError("Password must contain letters and digits");
}

export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "company";

/** Seed the three configurable plans when the platform is empty (prices/limits remain editable in Super Admin). */
export async function ensureDefaultPlans(tx: Tx) {
  const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(plans);
  if (n > 0) return;
  await tx.insert(plans).values(DEFAULT_PLANS);
}

export async function seedSystemRoles(tx: Tx, tenantId: string) {
  await tx.insert(roles).values(Object.entries(SYSTEM_ROLES).map(([key, r]) => ({ tenantId, key, name: r.name, isSystem: true, permissions: r.permissions }))).onConflictDoNothing();
}

export async function seedTenantDefaults(tx: Tx, tenantId: string) {
  await tx.insert(grades).values(DEFAULT_GRADES.map((g) => ({ ...g, tenantId }))).onConflictDoNothing();
  await tx.insert(packagingFormats).values(DEFAULT_FORMATS.map((f) => ({ ...f, tenantId }))).onConflictDoNothing();
}

export async function provisionTenant(tx: Tx, i: { companyName: string; ownerName: string; email: string; password: string; language?: string; currency?: string; planCode?: string }) {
  validatePassword(i.password);
  const email = i.email.trim().toLowerCase();
  const [exists] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
  if (exists) throw new BizError("An account with this email already exists");
  await ensureDefaultPlans(tx);
  const [plan] = await tx.select().from(plans).where(eq(plans.code, i.planCode ?? "professional"));
  if (!plan) throw new BizError("Plan not found");
  let slug = slugify(i.companyName);
  for (let n = 1; ; n++) {
    const [s] = await tx.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, slug));
    if (!s) break;
    slug = `${slugify(i.companyName)}-${n + 1}`;
  }
  const trialEnds = new Date(Date.now() + plan.trialDays * 86400000);
  const [tenant] = await tx.insert(tenants).values({
    name: i.companyName, slug, status: "trial", planId: plan.id, trialEndsAt: trialEnds, defaultLanguage: i.language ?? "en", baseCurrency: i.currency ?? "TND",
    branding: { companyName: i.companyName },
  }).returning();
  await tx.insert(subscriptions).values({ tenantId: tenant.id, planId: plan.id, status: "trial", currentPeriodEnd: trialEnds });
  await seedSystemRoles(tx, tenant.id);
  await seedTenantDefaults(tx, tenant.id);
  const [owner] = await tx.insert(users).values({ tenantId: tenant.id, email, name: i.ownerName, passwordHash: await hashPassword(i.password), roleKey: "owner", language: i.language ?? "en" }).returning();
  return { tenant, owner };
}

export async function importStarterCatalog(tx: Tx, tenantId: string) {
  let n = 0;
  for (const p of STARTER_PRODUCTS) {
    const r = await tx.insert(products).values({ tenantId, ...p, storageType: p.storageType as "refrigerated" | "ambient", notes: "Starter values — review and adjust to your own storage practice." }).onConflictDoNothing().returning({ id: products.id });
    n += r.length;
  }
  return n;
}

export async function getPlatformSetting<T>(tx: Tx, key: string, fallback: T): Promise<T> {
  const [r] = await tx.select().from(platformSettings).where(eq(platformSettings.key, key));
  return (r?.value as T) ?? fallback;
}

export async function seedCrateTypeIfNone(tx: Tx, tenantId: string) {
  const [c] = await tx.select({ id: crateTypes.id }).from(crateTypes).where(eq(crateTypes.tenantId, tenantId)).limit(1);
  return !!c;
}
export { and };
