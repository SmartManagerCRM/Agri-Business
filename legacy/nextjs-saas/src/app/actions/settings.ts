"use server";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { expenses, purchases, roles, salesOrders, supportTickets, tenants, users } from "@/db/schema";
import { defineAction, zBool, zId, zOptNum, zOptStr } from "@/lib/action";
import { audit, BizError } from "@/services/common";
import { hashPassword, validatePassword } from "@/services/tenants";
import { ALL_PERMISSIONS, SYSTEM_ROLES } from "@/lib/permissions";
import { ALLOWED_MIME, MAX_FILE, putFile } from "@/lib/storage";
import { cookies } from "next/headers";

const strArr = z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string()));

export const saveCompanyAction = defineAction(
  z.object({ name: z.string().min(2).max(120), companyName: zOptStr, address: zOptStr, phone: zOptStr, email: zOptStr, taxId: zOptStr, primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), footer: zOptStr, defaultLanguage: z.enum(["en", "fr", "ar"]), baseCurrency: z.string().length(3), allocationStrategy: z.enum(["FIFO", "FEFO"]), defaultStorageCostKgDay: zOptNum }),
  { perm: "settings.manage", revalidate: ["/app"] },
  async (i, tx, ctx, s, fd) => {
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, ctx.tenantId));
    if (i.baseCurrency !== t.baseCurrency) {
      const [a] = await tx.select({ n: sql<number>`count(*)::int` }).from(purchases); const [b] = await tx.select({ n: sql<number>`count(*)::int` }).from(salesOrders); const [c] = await tx.select({ n: sql<number>`count(*)::int` }).from(expenses);
      if (a.n + b.n + c.n > 0) throw new BizError("The base currency cannot be changed once transactions exist (historic amounts are stored in it).");
    }
    let logoUrl = t.branding.logoUrl;
    const logo = fd.get("logo");
    if (logo instanceof File && logo.size > 0) {
      if (!logo.type.startsWith("image/") || !ALLOWED_MIME.includes(logo.type) || logo.size > MAX_FILE) throw new BizError("Logo must be a PNG/JPEG/WebP image under 10 MB");
      const key = `${ctx.tenantId}/branding/${randomUUID()}.${logo.type.split("/")[1]}`;
      await putFile(key, new Uint8Array(await logo.arrayBuffer()), logo.type); logoUrl = `/api/files/${key}`;
    }
    const branding = { ...t.branding, companyName: i.companyName, address: i.address, phone: i.phone, email: i.email, taxId: i.taxId, primaryColor: i.primaryColor, footer: i.footer, logoUrl };
    await tx.update(tenants).set({ name: i.name, branding, defaultLanguage: i.defaultLanguage, baseCurrency: i.baseCurrency, allocationStrategy: i.allocationStrategy, defaultStorageCostKgDay: i.defaultStorageCostKgDay ?? 0, updatedAt: new Date() }).where(eq(tenants.id, ctx.tenantId));
    await audit(tx, ctx, "update", "tenant_settings", ctx.tenantId, { strategy: t.allocationStrategy, base: t.baseCurrency }, { strategy: i.allocationStrategy, base: i.baseCurrency });
    void s; (await cookies()).set("sm_lang", i.defaultLanguage, { path: "/", maxAge: 365 * 86400 });
    return { message: "Settings saved" };
  },
);

async function userLimit(tx: Parameters<Parameters<typeof defineAction>[2]>[1], tenantId: string) {
  const [t] = await tx.select().from(tenants).where(eq(tenants.id, tenantId));
  const lim = t.planId ? (await tx.execute(sql`select limits from plans where id = ${t.planId}`)).rows[0] as { limits: Record<string, number | null> } | undefined : undefined;
  const max = lim?.limits?.maxUsers;
  if (max !== null && max !== undefined) {
    const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.tenantId, tenantId), eq(users.active, true)));
    if (n >= max) throw new BizError(`Your plan allows ${max} active user(s). Upgrade to add more.`);
  }
}

export const createUserAction = defineAction(
  z.object({ name: z.string().min(2).max(120), email: z.string().email(), password: z.string().min(10, "At least 10 characters"), roleKey: z.string().min(1), language: z.enum(["en", "fr", "ar"]).default("en") }),
  { perm: "users.manage", revalidate: ["/app/settings/users"] },
  async (i, tx, ctx) => {
    validatePassword(i.password);
    const [r] = await tx.select().from(roles).where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.key, i.roleKey)));
    if (!r) throw new BizError("Role not found");
    await userLimit(tx, ctx.tenantId);
    const email = i.email.toLowerCase();
    const [ex] = await tx.execute(sql`select 1 from users where lower(email) = ${email}`).then((x) => x.rows);
    if (ex) throw new BizError("A user with this email already exists");
    const [u] = await tx.insert(users).values({ tenantId: ctx.tenantId, email, name: i.name, passwordHash: await hashPassword(i.password), roleKey: i.roleKey, language: i.language }).returning({ id: users.id });
    await audit(tx, ctx, "create", "user", u.id, null, { email, role: i.roleKey });
    return { message: "User created" };
  },
);

export const updateUserAction = defineAction(
  z.object({ userId: zId, roleKey: z.string().min(1), active: zBool, extra: strArr, newPassword: zOptStr }),
  { perm: "users.manage", revalidate: ["/app/settings/users"] },
  async (i, tx, ctx, s) => {
    const [u] = await tx.select().from(users).where(and(eq(users.id, i.userId), eq(users.tenantId, ctx.tenantId)));
    if (!u) throw new BizError("User not found");
    if (u.id === s.user.id && (!i.active || i.roleKey !== u.roleKey)) throw new BizError("You cannot disable or change the role of your own account");
    if (u.roleKey === "owner" && (i.roleKey !== "owner" || !i.active)) { const [{ n }] = await tx.select({ n: sql<number>`count(*)::int` }).from(users).where(and(eq(users.tenantId, ctx.tenantId), eq(users.roleKey, "owner"), eq(users.active, true))); if (n <= 1) throw new BizError("The last active owner cannot be removed"); }
    const [r] = await tx.select().from(roles).where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.key, i.roleKey)));
    if (!r) throw new BizError("Role not found");
    if (i.active && !u.active) await userLimit(tx, ctx.tenantId);
    const extra = i.extra.filter((p) => ALL_PERMISSIONS.includes(p));
    const set: Partial<typeof users.$inferInsert> = { roleKey: i.roleKey, active: i.active, extraPermissions: extra };
    if (i.newPassword) { validatePassword(i.newPassword); set.passwordHash = await hashPassword(i.newPassword); set.failedLogins = 0; set.lockedUntil = null; }
    await tx.update(users).set(set).where(eq(users.id, u.id));
    await audit(tx, ctx, "update", "user", u.id, { role: u.roleKey, active: u.active }, { role: i.roleKey, active: i.active, extra, passwordReset: !!i.newPassword });
    return { message: "User updated" };
  },
);

export const saveRoleAction = defineAction(
  z.object({ key: z.string().regex(/^[a-z0-9_]{2,40}$/, "Lowercase letters, digits, underscore"), name: z.string().min(2).max(60), permissions: strArr }),
  { perm: "users.manage", revalidate: ["/app/settings/users"] },
  async (i, tx, ctx) => {
    if (i.key === "owner") throw new BizError("The owner role cannot be modified");
    const perms = i.permissions.filter((p) => ALL_PERMISSIONS.includes(p));
    const [ex] = await tx.select().from(roles).where(and(eq(roles.tenantId, ctx.tenantId), eq(roles.key, i.key)));
    if (ex?.isSystem && !(i.key in SYSTEM_ROLES)) throw new BizError("Invalid role");
    if (ex) await tx.update(roles).set({ name: i.name, permissions: perms }).where(eq(roles.id, ex.id));
    else await tx.insert(roles).values({ tenantId: ctx.tenantId, key: i.key, name: i.name, permissions: perms, isSystem: false });
    await audit(tx, ctx, ex ? "update" : "create", "role", i.key, ex?.permissions, perms);
    return { message: "Role saved" };
  },
);

export const createTicketAction = defineAction(z.object({ subject: z.string().min(3).max(200), body: z.string().min(5).max(4000), priority: z.enum(["low", "normal", "high"]).default("normal") }), { revalidate: ["/app/settings/support"] },
  async (i, tx, ctx) => { await tx.insert(supportTickets).values({ tenantId: ctx.tenantId, userId: ctx.userId, ...i }); return { message: "Ticket sent to support" }; });
