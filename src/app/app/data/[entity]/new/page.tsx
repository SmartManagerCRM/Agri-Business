import { notFound, redirect } from "next/navigation";
import { requireModule } from "@/lib/auth";
import { ENTITIES } from "@/lib/entities";
import { Card, PageHeader } from "@/components/ui";
import { EntityForm } from "@/components/EntityForm";
import { getT } from "@/lib/i18n/server";

export default async function NewEntity({ params, searchParams }: { params: Promise<{ entity: string }>; searchParams: Promise<Record<string, string>> }) {
  const { entity } = await params; const ent = ENTITIES[entity]; if (!ent) notFound();
  const s = await requireModule(ent.module, "manage");
  if (ent.feature && !s.features.has(ent.feature)) redirect(`/app/upgrade?feature=${ent.feature}`);
  const t = await getT(); const sp = await searchParams;
  return (<><PageHeader title={`${t("New")} ${t(ent.singular)}`} back={{ href: `/app/data/${ent.key}`, label: ent.title }} /><Card><EntityForm s={s} entity={ent} defaults={sp} /></Card></>);
}
