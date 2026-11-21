"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { withBypass } from "@/db";
import { plans, platformSettings, subscriptionPayments, subscriptions, supportTickets, tenants, users } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth";
import { errState, formToObject, zodState, zBool, zDate, zId, zNum, zOptNum, zOptStr, type ActionState } from "@/lib/action";
import { audit, BizError } from "@/services/common";
import { ALL_FEATURES } from "@/lib/permissions";

function adminAction<S extends z.ZodTypeAny>(schema: S, fn: (i: z.infer<S>, tx: Parameters<Parameters<typeof withBypass>[0]>[0], adminId: string) => Promise<{ message?: string; redirect?: string } | void>, paths: string[] = []) {
  return async (_p: ActionState, fd: FormData): Promise<ActionState> => {
    try {
      const s = await requireSuperAdmin();
      const parsed = schema.safeParse(formToObject(fd));
      if (!parsed.success) return zodState(parsed.error);
      const r = await withBypass((tx) => fn(parsed.data, tx, s.user.id));
      for (const p of paths) revalidatePath(p);
      return { ok: true, ...(r ?? {}) };
    } catch (e) { if ((e as { digest?: string }).digest?.startsWith("NEXT_REDIRECT")) throw e; return errState(e); }
  };
}
const arr = z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string()));
const limit = z.preprocess((v) => (v === undefined || v === "" ? null : v), z.coerce.number().int().min(0).nullable());

export const savePlanAction = adminAction(
  z.object({ id: z.string().uuid().optional(), code: z.string().regex(/^[a-z0-9_]{2,30}$/), name: z.string().min(2), description: zOptStr, priceMonthly: zNum.min(0), priceYearly: zNum.min(0), currency: z.string().length(3), trialDays: zNum.int().min(0), sortOrder: zOptNum, active: zBool, maxUsers: limit, maxWarehouses: limit, maxProducts: limit, maxBranches: limit, features: arr }),
  async (i, tx, adminId) => {
    const v = { code: i.code, name: i.name, description: i.description ?? null, priceMonthly: i.priceMonthly, priceYearly: i.priceYearly, currency: i.currency, trialDays: i.trialDays, sortOrder: i.sortOrder ?? 0, active: i.active,
      limits: { maxUsers: i.maxUsers, maxWarehouses: i.maxWarehouses, maxProducts: i.maxProducts, maxBranches: i.maxBranches }, features: i.features.filter((f) => (ALL_FEATURES as readonly string[]).includes(f)) };
    if (i.id) await tx.update(plans).set(v).where(eq(plans.id, i.id)); else await tx.insert(plans).values(v);
    await audit(tx, { tenantId: "", userId: adminId }, i.id ? "update" : "create", "plan", i.code, null, v);
    return { message: "Plan saved" };
  }, ["/admin/plans"]);

export const tenantStatusAction = adminAction(z.object({ tenantId: zId, status: z.enum(["trial", "active", "suspended", "cancelled"]) }), async (i, tx, adminId) => {
  await tx.update(tenants).set({ status: i.status, updatedAt: new Date() }).where(eq(tenants.id, i.tenantId));
  await tx.update(subscriptions).set({ status: i.status === "active" ? "active" : i.status === "trial" ? "trial" : i.status === "cancelled" ? "cancelled" : "past_due" }).where(eq(subscriptions.tenantId, i.tenantId));
  await tx.insert((await import("@/db/schema")).auditLogs).values({ tenantId: i.tenantId, userId: adminId, userName: "platform admin", action: "status", entity: "tenant", entityId: i.tenantId, after: { status: i.status } });
  return { message: "Status updated" };
}, ["/admin", "/admin/tenants"]);

export const tenantPlanAction = adminAction(z.object({ tenantId: zId, planId: zId, billingCycle: z.enum(["monthly", "yearly"]).default("monthly"), trialEndsAt: z.string().optional() }), async (i, tx) => {
  const [p] = await tx.select().from(plans).where(eq(plans.id, i.planId)); if (!p) throw new BizError("Plan not found");
  const trial = i.trialEndsAt ? new Date(i.trialEndsAt + "T23:59:59Z") : undefined;
  await tx.update(tenants).set({ planId: i.planId, ...(trial ? { trialEndsAt: trial } : {}), updatedAt: new Date() }).where(eq(tenants.id, i.tenantId));
  await tx.insert(subscriptions).values({ tenantId: i.tenantId, planId: i.planId, status: "active", billingCycle: i.billingCycle, currentPeriodEnd: new Date(Date.now() + (i.billingCycle === "yearly" ? 365 : 30) * 86400000) });
  return { message: "Plan updated" };
}, ["/admin/tenants"]);

export const recordSubscriptionPaymentAction = adminAction(z.object({ tenantId: zId, amount: zNum.positive(), currency: z.string().length(3), method: z.string().min(2), reference: zOptStr, paidAt: zDate, notes: zOptStr, activate: zBool, extendDays: zOptNum }), async (i, tx, adminId) => {
  await tx.insert(subscriptionPayments).values({ tenantId: i.tenantId, amount: i.amount, currency: i.currency, method: i.method, reference: i.reference ?? null, paidAt: new Date(i.paidAt), notes: i.notes ?? null, recordedBy: adminId });
  if (i.activate) {
    await tx.update(tenants).set({ status: "active", updatedAt: new Date() }).where(eq(tenants.id, i.tenantId));
    await tx.update(subscriptions).set({ status: "active", currentPeriodEnd: new Date(Date.now() + (i.extendDays ?? 30) * 86400000) }).where(eq(subscriptions.tenantId, i.tenantId));
  }
  return { message: "Payment recorded" };
}, ["/admin/tenants", "/admin/payments"]);

export const respondTicketAction = adminAction(z.object({ ticketId: zId, status: z.enum(["open", "in_progress", "resolved", "closed"]), response: zOptStr }), async (i, tx) => {
  await tx.update(supportTickets).set({ status: i.status, response: i.response ?? null, updatedAt: new Date() }).where(eq(supportTickets.id, i.ticketId)); return { message: "Ticket updated" };
}, ["/admin/support"]);

export const savePlatformSettingsAction = adminAction(z.object({ platformName: z.string().min(2), supportEmail: z.string().email().optional(), registrationOpen: zBool, announcement: zOptStr }), async (i, tx) => {
  for (const [k, v] of Object.entries({ platformName: i.platformName, supportEmail: i.supportEmail ?? "", registrationOpen: i.registrationOpen, announcement: i.announcement ?? "" })) {
    await tx.insert(platformSettings).values({ key: k, value: v as never }).onConflictDoUpdate({ target: platformSettings.key, set: { value: v as never, updatedAt: new Date() } });
  }
  return { message: "Saved" };
}, ["/admin/settings"]);

export const resetUserPasswordAction = adminAction(z.object({ userId: zId, password: z.string().min(10) }), async (i, tx) => {
  const { hashPassword, validatePassword } = await import("@/services/tenants"); validatePassword(i.password);
  await tx.update(users).set({ passwordHash: await hashPassword(i.password), failedLogins: 0, lockedUntil: null }).where(eq(users.id, i.userId)); return { message: "Password reset" };
});
