"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z, type ZodTypeAny } from "zod";
import * as S from "@/db/schema";
import { assertCan, assertFeature, getSession, tenantRun } from "@/lib/auth";
import { ENTITIES, loadOptions, type EntityField } from "@/lib/entities";
import { audit, BizError } from "@/services/common";
import { errState, formToObject, isRedirect, zodState, type ActionState } from "@/lib/action";
import { ALLOWED_MIME, MAX_FILE, putFile } from "@/lib/storage";

function fieldSchema(f: EntityField, staticOpts?: string[]): ZodTypeAny {
  const req = !!f.required;
  switch (f.type) {
    case "number": {
      let n = z.coerce.number({ invalid_type_error: "Must be a number" });
      if (f.min !== undefined) n = n.min(f.min, `Minimum ${f.min}`);
      if (f.max !== undefined) n = n.max(f.max, `Maximum ${f.max}`);
      return req ? n : z.preprocess((v) => (v === undefined || v === "" ? undefined : v), n.optional());
    }
    case "checkbox": return z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
    case "date": return req ? z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date") : z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date").optional();
    case "email": return req ? z.string().email("Invalid email") : z.string().email("Invalid email").optional();
    case "multi": return z.preprocess((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]), z.array(z.string().max(100)).max(100));
    case "select": {
      const base = staticOpts ? z.enum(staticOpts as [string, ...string[]], { errorMap: () => ({ message: "Invalid choice" }) }) : z.string().max(100);
      return req ? base : base.optional();
    }
    case "image": return z.any().optional();
    default: { const s = z.string().max(f.type === "textarea" ? 4000 : 500); return req ? s.min(1, "Required") : s.optional(); }
  }
}

export async function saveEntityAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const raw = formToObject(fd);
    const ent = ENTITIES[String(raw.__entity)];
    if (!ent) throw new BizError("Unknown entity");
    const id = raw.__id ? String(raw.__id) : null;
    const s = await getSession();
    if (!s || s.user.isSuperAdmin) throw new BizError("Please sign in again");
    assertCan(s, `${ent.module}.manage`);
    if (ent.feature) assertFeature(s, ent.feature);
    if (id && ent.immutable) throw new BizError("This record cannot be edited");

    const res = await tenantRun(s, async (tx, ctx) => {
      const shape: Record<string, ZodTypeAny> = {};
      const sources: Record<string, Set<string>> = {};
      for (const f of ent.fields) {
        const staticOpts = f.options ? (f.options as (string | { value: string })[]).map((o) => (typeof o === "string" ? o : o.value)) : undefined;
        shape[f.name] = fieldSchema(f, staticOpts);
        if (f.source && (f.type === "select")) sources[f.name] = new Set((await loadOptions(tx, ctx, f.source)).map((o) => o.value));
      }
      const parsed = z.object(shape).safeParse(raw);
      if (!parsed.success) return { zerr: parsed.error };
      const v = parsed.data as Record<string, unknown>;
      for (const [k, set] of Object.entries(sources)) if (v[k] && !set.has(String(v[k]))) throw new BizError("Invalid reference selected");
      // image upload
      for (const f of ent.fields.filter((x) => x.type === "image")) {
        const file = fd.get(f.name);
        if (file instanceof File && file.size > 0) {
          if (!ALLOWED_MIME.includes(file.type) || !file.type.startsWith("image/")) throw new BizError("Only image files are allowed");
          if (file.size > MAX_FILE) throw new BizError("File too large (max 10 MB)");
          const key = `${ctx.tenantId}/images/${randomUUID()}.${file.type.split("/")[1]}`;
          await putFile(key, new Uint8Array(await file.arrayBuffer()), file.type);
          v[f.name] = `/api/files/${key}`;
        } else delete v[f.name];
      }
      for (const f of ent.fields) if (v[f.name] === undefined && f.type !== "checkbox" && f.type !== "multi") v[f.name] = id ? null : undefined;
      const table = (S as unknown as Record<string, never>)[ent.table] as unknown as typeof S.products;
      let row: Record<string, unknown>;
      if (id) {
        const [before] = await tx.select().from(table).where(and(eq(table.id, id), eq(table.tenantId, ctx.tenantId)));
        if (!before) throw new BizError("Record not found");
        const [r] = await tx.update(table).set({ ...(v as object) } as never).where(and(eq(table.id, id), eq(table.tenantId, ctx.tenantId))).returning();
        row = r as never;
        await audit(tx, ctx, "update", ent.key, id, before, r);
      } else {
        if (ent.create) { const c = await ent.create(tx, ctx, v); const [r] = await tx.select().from(table).where(eq(table.id, c.id)); row = r as never; }
        else { const [r] = await tx.insert(table).values({ tenantId: ctx.tenantId, ...(v as object) } as never).returning(); row = r as never; }
        await audit(tx, ctx, "create", ent.key, row.id as string, null, row);
      }
      if (ent.after) await ent.after(tx, ctx, row, !id);
      return { ok: true };
    });
    if ("zerr" in res && res.zerr) return zodState(res.zerr);
    revalidatePath(`/app/data/${ent.key}`);
    redirect(`/app/data/${ent.key}`);
  } catch (e) { if (isRedirect(e)) throw e; return errState(e); }
}

export async function deleteEntityAction(_prev: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const raw = formToObject(fd);
    const ent = ENTITIES[String(raw.__entity)];
    if (!ent || !ent.canDelete) throw new BizError("This record type cannot be deleted");
    const s = await getSession();
    if (!s || s.user.isSuperAdmin) throw new BizError("Please sign in again");
    assertCan(s, `${ent.module}.manage`);
    await tenantRun(s, async (tx, ctx) => {
      const table = (S as unknown as Record<string, never>)[ent.table] as unknown as typeof S.products;
      const [before] = await tx.select().from(table).where(and(eq(table.id, String(raw.__id)), eq(table.tenantId, ctx.tenantId)));
      if (!before) throw new BizError("Record not found");
      await tx.delete(table).where(and(eq(table.id, String(raw.__id)), eq(table.tenantId, ctx.tenantId)));
      await audit(tx, ctx, "delete", ent.key, String(raw.__id), before, null);
    });
    redirect(`/app/data/${ent.key}`);
  } catch (e) { if (isRedirect(e)) throw e; return errState(e); }
}
