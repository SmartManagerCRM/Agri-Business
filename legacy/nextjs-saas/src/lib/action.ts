import "server-only";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError, type ZodTypeAny, z } from "zod";
import type { Tx } from "@/db";
import { assertCan, assertFeature, getSession, tenantRun, type Session } from "./auth";
import { BizError, type Ctx } from "@/services/common";

export type ActionState = { ok?: boolean; error?: string; message?: string; redirect?: string; fieldErrors?: Record<string, string> } | null;

/** Turn a FormData into a plain object; empty strings become undefined; repeated keys become arrays. */
export function formToObject(fd: FormData): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("$ACTION")) continue;
    const val = typeof v === "string" ? (v.trim() === "" ? undefined : v.trim()) : v;
    if (k in o) o[k] = ([] as unknown[]).concat(o[k] as never, val as never);
    else o[k] = val;
  }
  return o;
}

export const zNum = z.coerce.number({ invalid_type_error: "Must be a number" });
export const zOptNum = z.preprocess((v) => (v === undefined || v === "" ? undefined : v), z.coerce.number().optional());
export const zBool = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
export const zId = z.string().uuid("Select a value");
export const zOptId = z.preprocess((v) => (v === "" || v === "none" ? undefined : v), z.string().uuid().optional());
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date");
export const zOptDate = z.preprocess((v) => (v === "" ? undefined : v), zDate.optional());
export const zStr = z.string().min(1, "Required").max(500);
export const zOptStr = z.string().max(2000).optional();

export interface RunOpts { perm?: string; feature?: string; revalidate?: string[]; }

/**
 * Wrap a server action: authentication, permission, plan feature, validation, tenant-scoped transaction and friendly errors.
 */
export function defineAction<S extends ZodTypeAny>(schema: S, opts: RunOpts, fn: (input: z.infer<S>, tx: Tx, ctx: Ctx, s: Session, fd: FormData) => Promise<string | void | { redirect?: string; message?: string }>) {
  return async (_prev: ActionState, fd: FormData): Promise<ActionState> => {
    try {
      const s = await getSession();
      if (!s || s.user.isSuperAdmin) return { error: "Please sign in again" };
      if (opts.perm) assertCan(s, opts.perm); else if (s.access !== "ok") throw new BizError("Your subscription is not active");
      if (opts.feature) assertFeature(s, opts.feature);
      const parsed = schema.safeParse(formToObject(fd));
      if (!parsed.success) return zodState(parsed.error);
      const res = await tenantRun(s, (tx, ctx) => fn(parsed.data, tx, ctx, s, fd));
      for (const p of opts.revalidate ?? []) revalidatePath(p);
      const target = typeof res === "string" ? res : res?.redirect;
      if (target) redirect(target);
      return { ok: true, ...(typeof res === "object" && res ? res : {}) };
    } catch (e) {
      if (isRedirect(e)) throw e;
      return errState(e);
    }
  };
}

export const isRedirect = (e: unknown) => typeof (e as { digest?: unknown })?.digest === "string" && ((e as { digest: string }).digest).startsWith("NEXT_REDIRECT");

export function zodState(e: ZodError): ActionState {
  const fieldErrors: Record<string, string> = {};
  for (const i of e.issues) fieldErrors[i.path.join(".")] = i.message;
  return { error: "Please check the highlighted fields", fieldErrors };
}

export function errState(e: unknown): ActionState {
  if (e instanceof BizError) return { error: e.message };
  if (e instanceof ZodError) return zodState(e);
  const msg = (e as { message?: string; cause?: { message?: string; code?: string } });
  const code = msg.cause?.code;
  if (code === "23505") return { error: "A record with the same unique value already exists" };
  if (code === "23503") return { error: "This record is referenced by other data and cannot be changed/removed" };
  if (code === "23514") return { error: "Operation rejected: it would break an integrity rule (e.g. negative stock)" };
  if (code === "42501" || /row-level security/i.test(msg.cause?.message ?? msg.message ?? "")) return { error: "Access denied" };
  console.error("[action]", e);
  return { error: "Unexpected error. The operation was rolled back." };
}
