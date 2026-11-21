import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, LinkButton } from "@/components/ui";
import { FilterBar } from "@/components/FilterBar";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { coldRooms, crates, crateTypes, grades, products, purchaseLots } from "@/db/schema";
import { crateCounts } from "@/services/crates";
import { createCratesAction } from "@/app/actions/stock";
import { loadOptions } from "@/lib/entities";
import { fmtDateTime, fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import Link from "next/link";

export const dynamic = "force-dynamic";
export default async function CratesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams; const s = await requireModule("crates"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => {
    const conds = [eq(crates.tenantId, ctx.tenantId)];
    if (sp.status) conds.push(eq(crates.status, sp.status as "empty"));
    if (sp.typeId) conds.push(eq(crates.typeId, sp.typeId));
    if (sp.productId) conds.push(eq(crates.productId, sp.productId));
    const rows = await tx.select({ c: crates, type: crateTypes.name, maxKg: crateTypes.maxKg, product: products.name, lot: purchaseLots.lotNo, grade: grades.name, room: coldRooms.name })
      .from(crates).innerJoin(crateTypes, eq(crateTypes.id, crates.typeId)).leftJoin(products, eq(products.id, crates.productId)).leftJoin(purchaseLots, eq(purchaseLots.id, crates.lotId)).leftJoin(grades, eq(grades.id, crates.gradeId)).leftJoin(coldRooms, eq(coldRooms.id, crates.coldRoomId))
      .where(and(...conds)).orderBy(desc(crates.code)).limit(500);
    return { rows, counts: await crateCounts(tx, ctx), types: await loadOptions(tx, ctx, "crateTypes"), products: await loadOptions(tx, ctx, "products") };
  });
  const c = d.counts;
  const statusQ = (st: string) => `/app/crates?status=${st}`;
  return (
    <>
      <PageHeader title="Plastic crates" subtitle={t("Reusable assets — tracked separately from the agricultural stock they hold.")} actions={<><LinkButton href="/app/crates/scan" variant="accent">📷 {t("Scan QR")}</LinkButton><LinkButton href={`/app/crates/labels${sp.status ? `?status=${sp.status}` : ""}`} variant="ghost">🖨 {t("Print labels")}</LinkButton><LinkButton href="/app/data/crate-types" variant="ghost">{t("Crate types")}</LinkButton></>} />
      <Grid cols={5} className="mb-4">
        <Stat label={t("Total crates")} value={c.total} href="/app/crates" /><Stat label={t("Occupied")} value={c.occupied} tone="good" href={statusQ("occupied")} /><Stat label={t("Empty")} value={c.empty} href={statusQ("empty")} />
        <Stat label={t("Damaged / maintenance")} value={c.damaged + c.maintenance + c.cleaning} tone={c.damaged ? "warn" : undefined} href={statusQ("damaged")} /><Stat label={t("Missing")} value={c.lost} tone={c.lost ? "bad" : undefined} href={statusQ("lost")} />
      </Grid>
      {can(s, "crates.manage") && (
        <Card title={t("Register new crates (unique ID + QR generated automatically)")} className="mb-4">
          <ActionForm action={createCratesAction} submit="Create crates"><FormGrid cols={3}><Field label="Crate type" name="typeId" type="select" required options={d.types} /><Field label="How many" name="count" type="number" required min={1} max={500} defaultValue={10} /></FormGrid></ActionForm>
          {d.types.length === 0 && <p className="mt-2 text-sm text-amber-700">{t("Create a crate type first.")} <Link href="/app/data/crate-types/new" className="underline">{t("New crate type")}</Link></p>}
        </Card>
      )}
      <FilterBar values={sp} filters={[{ name: "status", label: "Status", options: ["empty", "occupied", "reserved", "cleaning", "damaged", "maintenance", "lost"] }, { name: "typeId", label: "Type", options: d.types }, { name: "productId", label: "Product", options: d.products }]} />
      <Card pad={false}><DataTable rowHref={(r) => `/app/crates/${r.c.id}`} rows={d.rows} cols={[
        { key: "code", label: "Crate", render: (r) => r.c.code }, { key: "type", label: "Type", render: (r) => `${r.type} (${r.maxKg} kg)` }, { key: "st", label: "Status", render: (r) => <StatusBadge value={r.c.status} /> },
        { key: "p", label: "Product", render: (r) => r.product ?? "—" }, { key: "l", label: "Lot", render: (r) => r.lot ?? "—" }, { key: "g", label: "Grade", render: (r) => r.grade ?? "—" }, { key: "w", label: "Net weight", align: "end", render: (r) => fmtKg(r.c.netKg) },
        { key: "r", label: "Location", render: (r) => r.room ?? "—" }, { key: "ld", label: "Loaded", render: (r) => fmtDateTime(r.c.loadedAt) }]} /></Card>
    </>
  );
}
