"use server";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { documents } from "@/db/schema";
import { assertCan, getSession, tenantRun } from "@/lib/auth";
import { audit, BizError } from "@/services/common";
import { errState, formToObject, type ActionState } from "@/lib/action";
import { ALLOWED_MIME, MAX_FILE, deleteFile, putFile } from "@/lib/storage";

const MODULE_OF: Record<string, string> = { supplier: "suppliers", customer: "customers", purchase: "purchases", lot: "purchases", reception: "reception", crate: "crates", order: "sales", expense: "finance" };

export async function saveFiles(tx: Parameters<Parameters<typeof tenantRun>[1]>[0], tenantId: string, userId: string | null, entityType: string, entityId: string, files: File[], kind: string) {
  let n = 0;
  for (const file of files) {
    if (!(file instanceof File) || file.size === 0) continue;
    if (!ALLOWED_MIME.includes(file.type)) throw new BizError(`File type not allowed: ${file.name}`);
    if (file.size > MAX_FILE) throw new BizError(`File too large (max 10 MB): ${file.name}`);
    const ext = (file.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
    const key = `${tenantId}/docs/${randomUUID()}.${ext}`;
    await putFile(key, new Uint8Array(await file.arrayBuffer()), file.type);
    await tx.insert(documents).values({ tenantId, entityType, entityId, fileName: file.name.slice(0, 200), mimeType: file.type, size: file.size, storageKey: key, kind, uploadedBy: userId });
    n++;
  }
  return n;
}

export async function uploadDocumentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const raw = formToObject(fd);
    const type = String(raw.entityType), id = String(raw.entityId);
    const mod = MODULE_OF[type];
    if (!mod || !/^[0-9a-f-]{36}$/i.test(id)) throw new BizError("Invalid target");
    const s = await getSession();
    if (!s || s.user.isSuperAdmin) throw new BizError("Please sign in again");
    assertCan(s, `${mod}.manage`);
    const files = fd.getAll("files") as File[];
    const n = await tenantRun(s, async (tx, ctx) => {
      const k = await saveFiles(tx, ctx.tenantId, ctx.userId, type, id, files, String(raw.kind ?? "document"));
      if (k) await audit(tx, ctx, "upload", type, id, null, { files: k });
      return k;
    });
    if (!n) throw new BizError("Choose a file to upload");
    return { ok: true, message: `${n} file(s) uploaded` };
  } catch (e) { return errState(e); }
}

export async function deleteDocumentAction(_p: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const raw = formToObject(fd);
    const s = await getSession();
    if (!s || s.user.isSuperAdmin) throw new BizError("Please sign in again");
    await tenantRun(s, async (tx, ctx) => {
      const [d] = await tx.select().from(documents).where(and(eq(documents.id, String(raw.id)), eq(documents.tenantId, ctx.tenantId)));
      if (!d) throw new BizError("Document not found");
      assertCan(s, `${MODULE_OF[d.entityType] ?? "settings"}.manage`);
      await tx.delete(documents).where(eq(documents.id, d.id));
      await deleteFile(d.storageKey);
      await audit(tx, ctx, "delete", "document", d.id, d, null);
    });
    return { ok: true };
  } catch (e) { return errState(e); }
}
