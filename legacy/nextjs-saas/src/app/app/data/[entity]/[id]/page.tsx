import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import * as S from "@/db/schema";
import { requireModule, tenantRun } from "@/lib/auth";
import { ENTITIES } from "@/lib/entities";
import { Card, PageHeader } from "@/components/ui";
import { EntityForm } from "@/components/EntityForm";
import { DeleteEntity } from "@/components/DeleteButton";
import { getT } from "@/lib/i18n/server";

export default async function EditEntity({ params }: { params: Promise<{ entity: string; id: string }> }) {
  const { entity, id } = await params; const ent = ENTITIES[entity]; if (!ent || ent.immutable || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule(ent.module, "manage"); const t = await getT();
  const table = (S as unknown as Record<string, typeof S.products>)[ent.table];
  const row = await tenantRun(s, async (tx, ctx) => (await tx.select().from(table).where(and(eq(table.id, id), eq(table.tenantId, ctx.tenantId))))[0]);
  if (!row) notFound();
  return (
    <>
      <PageHeader title={`${t("Edit")} ${t(ent.singular)}`} back={{ href: `/app/data/${ent.key}`, label: ent.title }} actions={ent.canDelete ? <DeleteEntity entity={ent.key} id={id} /> : undefined} />
      <Card><EntityForm s={s} entity={ent} row={row as unknown as Record<string, unknown>} /></Card>
    </>
  );
}
