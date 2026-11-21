"use server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { destroySession, login, createSessionCookie } from "@/lib/auth";
import { withBypass } from "@/db";
import { platformSettings } from "@/db/schema";
import { eq } from "drizzle-orm";
import { provisionTenant } from "@/services/tenants";
import { BizError } from "@/services/common";
import { errState, formToObject, isRedirect, type ActionState } from "@/lib/action";
import { headers } from "next/headers";

const attempts = new Map<string, { n: number; t: number }>();
async function throttle(key: string, max = 20) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0] ?? "local";
  const k = `${key}:${ip}`; const now = Date.now(); const a = attempts.get(k);
  if (!a || now - a.t > 600000) { attempts.set(k, { n: 1, t: now }); return; }
  if (++a.n > max) throw new BizError("Too many attempts. Please wait a few minutes.");
}

export async function loginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await throttle("login");
    const p = z.object({ email: z.string().email("Invalid email"), password: z.string().min(1, "Required") }).safeParse(formToObject(fd));
    if (!p.success) return { error: "Enter your email and password" };
    const r = await login(p.data.email, p.data.password);
    if (!r.ok) return { error: r.error };
    redirect(r.superAdmin ? "/admin" : "/app");
  } catch (e) { if (isRedirect(e)) throw e; return errState(e); }
}

export async function registerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    await throttle("register", 8);
    const p = z.object({ companyName: z.string().min(2, "Required").max(120), ownerName: z.string().min(2, "Required").max(120), email: z.string().email("Invalid email"), password: z.string().min(10, "At least 10 characters"), language: z.enum(["en", "fr", "ar"]).default("en"), currency: z.string().length(3).default("TND"), planCode: z.string().optional() }).safeParse(formToObject(fd));
    if (!p.success) return { error: "Please check the highlighted fields", fieldErrors: Object.fromEntries(p.error.issues.map((i) => [i.path.join("."), i.message])) };
    const { owner } = await withBypass(async (tx) => {
      const [open] = await tx.select().from(platformSettings).where(eq(platformSettings.key, "registrationOpen"));
      if (open && open.value === false) throw new BizError("New registrations are currently closed");
      return provisionTenant(tx, p.data);
    });
    await createSessionCookie(owner.id);
    redirect("/app/welcome");
  } catch (e) { if (isRedirect(e)) throw e; return errState(e); }
}

export async function logoutAction() { await destroySession(); redirect("/login"); }
