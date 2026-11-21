import { notFound } from "next/navigation";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, KV } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { Barcode } from "@/components/QrBarcode";
import { crateMovements, crates, crateTypes, grades, products, purchaseLots, coldRooms, storageLocations } from "@/db/schema";
import { crateStatusAction, finishCleaningAction, loadCrateAction, transferCrateAction, unloadCrateAction } from "@/app/actions/stock";
import { loadBalances, loadPlacements } from "@/lib/placements";
import { appOrigin, crateQrPayload, qrSvg } from "@/lib/qr";
import { fmtDateTime, fmtKg } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import { PrintButton } from "@/components/PrintButton";

export default async function CrateDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("crates"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ c: crates, type: crateTypes, product: products.name, lot: purchaseLots.lotNo, grade: grades.name, room: coldRooms.name, loc: storageLocations.label })
      .from(crates).innerJoin(crateTypes, eq(crateTypes.id, crates.typeId)).leftJoin(products, eq(products.id, crates.productId)).leftJoin(purchaseLots, eq(purchaseLots.id, crates.lotId)).leftJoin(grades, eq(grades.id, crates.gradeId)).leftJoin(coldRooms, eq(coldRooms.id, crates.coldRoomId)).leftJoin(storageLocations, eq(storageLocations.id, crates.locationId))
      .where(and(eq(crates.id, id), eq(crates.tenantId, ctx.tenantId)));
    if (!r) return null;
    const mv = await tx.select({ m: crateMovements, lot: purchaseLots.lotNo, product: products.name }).from(crateMovements).leftJoin(purchaseLots, eq(purchaseLots.id, crateMovements.lotId)).leftJoin(products, eq(products.id, crateMovements.productId)).where(eq(crateMovements.crateId, id)).orderBy(desc(crateMovements.createdAt)).limit(100);
    return { ...r, mv, places: await loadPlacements(tx, ctx), loose: (await loadBalances(tx, ctx, { raw: true, loose: true })) };
  });
  if (!d) notFound();
  const { c, type } = d; const origin = await appOrigin(); const svg = await qrSvg(crateQrPayload(origin, c.qrToken));
  const w = can(s, "crates.manage");
  const free = type.maxKg - c.netKg;
  return (
    <>
      <PageHeader title={c.code} subtitle={`${type.name} · max ${type.maxKg} kg`} back={{ href: "/app/crates", label: "Plastic crates" }} actions={<><StatusBadge value={c.status} /><PrintButton /></>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t("Label")} className="print-doc">
          <div className="flex flex-col items-center gap-2">
            <div className="h-40 w-40" dangerouslySetInnerHTML={{ __html: svg }} />
            <div className="w-48"><Barcode value={c.code} /></div>
            <div className="text-lg font-bold">{c.code}</div>
          </div>
        </Card>
        <Card title={t("Contents")} className="lg:col-span-2">
          <Grid cols={3} className="mb-3"><Stat label={t("Net weight")} value={fmtKg(c.netKg)} /><Stat label={t("Free capacity")} value={fmtKg(free)} /><Stat label={t("Loaded")} value={fmtDateTime(c.loadedAt)} /></Grid>
          <KV items={[[t("Product"), d.product], [t("Purchase lot"), c.lotId ? <Link key="l" className="text-brand-700 hover:underline" href={`/app/lots/${c.lotId}`}>{d.lot}</Link> : "—"], [t("Grade"), d.grade], [t("Storage"), d.loc ?? d.room], [t("Last seen"), fmtDateTime(c.lastSeenAt)]]} />
        </Card>
      </div>
      {w && (
        <div className="no-print mt-4 grid gap-4 lg:grid-cols-2">
          {["empty", "occupied"].includes(c.status) && free > 0 && d.loose.length > 0 && (
            <Card title={t("Load product into this crate")}><ActionForm action={loadCrateAction} submit="Load" resetOnSuccess><input type="hidden" name="crateId" value={c.id} />
              <FormGrid><Field label="From stock" name="balanceId" type="select" required span={2} options={d.loose.filter((b) => c.netKg === 0 || (b.lotId === c.lotId && b.grade === d.grade)).map((b) => ({ value: b.id, label: b.label }))} /><Field label={`Weight (kg) — max ${free}`} name="kg" type="number" required min={0} max={free} />
                {c.netKg === 0 && <Field label="Crate destination" name="to" type="select" options={d.places} empty="Keep at stock location" />}</FormGrid></ActionForm></Card>)}
          {c.netKg > 0 && (<>
            <Card title={t("Unload")}><ActionForm action={unloadCrateAction} submit="Unload" resetOnSuccess><input type="hidden" name="crateId" value={c.id} /><FormGrid><Field label="Weight (kg) — empty = all" name="kg" type="number" min={0} max={c.netKg} /><Field label="Put loose stock at" name="to" type="select" options={d.places} empty="Same place" /></FormGrid></ActionForm></Card></>)}
          {!["lost"].includes(c.status) && (
            <Card title={t("Transfer crate")}><ActionForm action={transferCrateAction} submit="Transfer" resetOnSuccess><input type="hidden" name="crateId" value={c.id} /><FormGrid><Field label="Destination" name="to" type="select" required options={d.places} /><Field label="Note" name="note" /></FormGrid></ActionForm></Card>)}
          <Card title={t("Status / cleaning / maintenance")}>
            <ActionForm action={crateStatusAction} submit="Update status" resetOnSuccess><input type="hidden" name="crateId" value={c.id} />
              <FormGrid><Field label="New status" name="status" type="select" required options={["empty", "reserved", "cleaning", "damaged", "maintenance", "lost"].filter((x) => x !== c.status)} /><Field label="Note" name="note" /></FormGrid></ActionForm>
            {c.status === "cleaning" && <div className="mt-3"><ActionForm action={finishCleaningAction} submit="Cleaning completed" compact><input type="hidden" name="crateId" value={c.id} /></ActionForm></div>}
            <p className="mt-2 text-xs text-slate-500">{t("A crate holding product must be unloaded before it can be marked damaged or under maintenance. Marking it lost writes its contents off as a loss.")}</p>
          </Card>
        </div>
      )}
      <Card title={t("Movement history")} className="mt-4" pad={false}>
        <DataTable rows={d.mv} cols={[{ key: "d", label: "Date", render: (r) => fmtDateTime(r.m.createdAt) }, { key: "t", label: "Event", render: (r) => t(r.m.type) }, { key: "s", label: "Status", render: (r) => (r.m.fromStatus !== r.m.toStatus ? `${r.m.fromStatus ?? "—"} → ${r.m.toStatus ?? "—"}` : r.m.toStatus) }, { key: "p", label: "Product / lot", render: (r) => (r.product ? `${r.product} · ${r.lot}` : "—") }, { key: "k", label: "Weight", align: "end", render: (r) => (r.m.kg ? fmtKg(r.m.kg) : "—") }, { key: "n", label: "Note", render: (r) => r.m.note }]} />
      </Card>
    </>
  );
}
