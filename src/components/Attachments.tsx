import { and, desc, eq } from "drizzle-orm";
import { documents } from "@/db/schema";
import { can, tenantRun, type Session } from "@/lib/auth";
import { ActionForm } from "./ActionForm";
import { Card } from "./ui";
import { uploadDocumentAction, deleteDocumentAction } from "@/app/actions/documents";
import { fmtDate } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

const MOD: Record<string, string> = { supplier: "suppliers", customer: "customers", purchase: "purchases", lot: "purchases", reception: "reception", crate: "crates", order: "sales" };

export async function Attachments({ s, entityType, entityId, kinds = ["document", "contract", "invoice", "photo"], title = "Documents & photos" }: { s: Session; entityType: string; entityId: string; kinds?: string[]; title?: string }) {
  const t = await getT();
  const docs = await tenantRun(s, (tx, ctx) => tx.select().from(documents).where(and(eq(documents.tenantId, ctx.tenantId), eq(documents.entityType, entityType), eq(documents.entityId, entityId))).orderBy(desc(documents.createdAt)));
  const canW = can(s, `${MOD[entityType] ?? "settings"}.manage`);
  return (
    <Card title={t(title)}>
      {docs.length === 0 ? <p className="text-sm text-slate-500">{t("No documents attached.")}</p> : (
        <ul className="divide-y divide-slate-100">
          {docs.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <a href={`/api/files/${d.storageKey}`} target="_blank" className="min-w-0 flex-1 truncate text-brand-700 hover:underline">
                {d.mimeType.startsWith("image/") ? "🖼" : "📎"} {d.fileName} <span className="text-xs text-slate-400">· {t(d.kind)} · {fmtDate(d.createdAt)}</span>
              </a>
              {canW && <ActionForm action={deleteDocumentAction} submit="Remove" compact danger confirm="Remove this document?"><input type="hidden" name="id" value={d.id} /></ActionForm>}
            </li>
          ))}
        </ul>
      )}
      {canW && (
        <ActionForm action={uploadDocumentAction} submit="Upload" resetOnSuccess className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="entityType" value={entityType} /><input type="hidden" name="entityId" value={entityId} />
          <input type="file" name="files" multiple required accept="image/*,application/pdf,.csv,.xlsx,.docx,.txt" className="input !w-auto" />
          <select name="kind" className="input !w-auto">{kinds.map((k) => <option key={k} value={k}>{t(k)}</option>)}</select>
        </ActionForm>
      )}
    </Card>
  );
}
