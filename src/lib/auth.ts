import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { and, eq } from "drizzle-orm";
import { withBypass, withTenant, type Tx } from "@/db";
import { plans, roles, tenants, users } from "@/db/schema";
import { BizError, type Ctx } from "@/services/common";
import { effectivePermissions, MODULE_FEATURE, SYSTEM_ROLES, type Module } from "./permissions";
import { verifyPassword } from "@/services/tenants";

const COOKIE = "sm_session";
const secret = () => {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 32) throw new Error("AUTH_SECRET must be set (min 32 chars)");
  return new TextEncoder().encode(s);
};

export async function createSessionCookie(userId: string) {
  const token = await new SignJWT({ uid: userId }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("7d").sign(secret());
  const c = await cookies();
  c.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && process.env.INSECURE_COOKIES !== "true", path: "/", maxAge: 7 * 86400 });
}
export async function destroySession() { (await cookies()).delete(COOKIE); }

export async function login(email: string, password: string): Promise<{ ok: true; superAdmin: boolean } | { ok: false; error: string }> {
  const e = email.trim().toLowerCase();
  const res = await withBypass(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.email, e)).limit(1);
    const fail = "Invalid email or password";
    if (!u) { await verifyPassword(password, "$2a$11$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalid"); return { ok: false as const, error: fail }; }
    if (u.lockedUntil && u.lockedUntil > new Date()) return { ok: false as const, error: "Account temporarily locked after repeated failures. Try again in a few minutes." };
    if (!u.active) return { ok: false as const, error: "Account disabled" };
    const good = await verifyPassword(password, u.passwordHash);
    if (!good) {
      const n = u.failedLogins + 1;
      await tx.update(users).set({ failedLogins: n, lockedUntil: n >= 5 ? new Date(Date.now() + 15 * 60000) : null }).where(eq(users.id, u.id));
      return { ok: false as const, error: fail };
    }
    await tx.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() }).where(eq(users.id, u.id));
    return { ok: true as const, id: u.id, superAdmin: u.isSuperAdmin };
  });
  if (!res.ok) return res;
  await createSessionCookie(res.id);
  return { ok: true, superAdmin: res.superAdmin };
}

export interface Session {
  user: typeof users.$inferSelect;
  tenant: typeof tenants.$inferSelect | null;
  plan: typeof plans.$inferSelect | null;
  perms: Set<string>;
  features: Set<string>;
  access: "ok" | "suspended" | "trial_expired";
  ctx: Ctx;
  lang: string;
}

export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let uid: string;
  try { uid = (await jwtVerify(token, secret())).payload.uid as string; } catch { return null; }
  const data = await withBypass(async (tx) => {
    const [u] = await tx.select().from(users).where(eq(users.id, uid));
    if (!u || !u.active) return null;
    if (u.isSuperAdmin || !u.tenantId) return { u, t: null, p: null, r: null };
    const [t] = await tx.select().from(tenants).where(eq(tenants.id, u.tenantId));
    const [p] = t?.planId ? await tx.select().from(plans).where(eq(plans.id, t.planId)) : [null];
    const [r] = await tx.select().from(roles).where(and(eq(roles.tenantId, u.tenantId), eq(roles.key, u.roleKey)));
    return { u, t: t ?? null, p: p ?? null, r: r ?? null };
  });
  if (!data) return null;
  const { u, t, p, r } = data;
  const rolePerms = r?.permissions ?? SYSTEM_ROLES[u.roleKey]?.permissions ?? [];
  let access: Session["access"] = "ok";
  if (t) {
    if (t.status === "suspended" || t.status === "cancelled") access = "suspended";
    else if (t.status === "trial" && t.trialEndsAt && t.trialEndsAt < new Date()) access = "trial_expired";
  }
  const hdr = await headers();
  return {
    user: u, tenant: t, plan: p, perms: u.isSuperAdmin ? new Set(["*"]) : effectivePermissions(rolePerms, u.extraPermissions, u.deniedPermissions),
    features: new Set(p?.features ?? []), access,
    ctx: { tenantId: t?.id ?? "", userId: u.id, userName: u.name, ip: hdr.get("x-forwarded-for")?.split(",")[0] ?? null },
    lang: u.language ?? t?.defaultLanguage ?? "en",
  };
});

export async function requireSession(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (s.user.isSuperAdmin) redirect("/admin");
  if (s.access !== "ok") redirect(`/blocked?reason=${s.access}`);
  return s;
}

export function can(s: Session, perm: string) { return s.perms.has("*") || s.perms.has(perm); }
export function hasFeature(s: Session, f: string) { return s.features.has(f); }

/** Page-level guard. Redirects to the dashboard when the user lacks the permission / the plan lacks the feature. */
export async function requireModule(module: Module, action: "view" | "manage" = "view"): Promise<Session> {
  const s = await requireSession();
  if (!can(s, `${module}.${action}`)) redirect("/app?denied=" + module);
  const feat = MODULE_FEATURE[module];
  if (feat && !hasFeature(s, feat)) redirect(`/app/upgrade?feature=${feat}`);
  return s;
}

export async function requireSuperAdmin(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect("/login");
  if (!s.user.isSuperAdmin) redirect("/app");
  return s;
}

/** Run a tenant-scoped unit of work for the current session (RLS enforced). */
export async function tenantRun<T>(s: Session, fn: (tx: Tx, ctx: Ctx) => Promise<T>): Promise<T> {
  return withTenant(s.ctx.tenantId, (tx) => fn(tx, s.ctx));
}

export function assertCan(s: Session, perm: string) {
  if (!can(s, perm)) throw new BizError("You do not have permission to do this");
  if (s.access !== "ok") throw new BizError("Your subscription is not active");
}
export function assertFeature(s: Session, feature: string) {
  if (!hasFeature(s, feature)) throw new BizError("This feature is not included in your subscription plan");
}
export async function planLimit(s: Session, key: string): Promise<number | null> {
  return s.plan?.limits?.[key] ?? null;
}
