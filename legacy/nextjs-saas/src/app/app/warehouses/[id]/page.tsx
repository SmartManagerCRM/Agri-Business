import { notFound } from "next/navigation";
import Link from "next/link";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { requireModule, tenantRun, can, hasFeature } from "@/lib/auth";
import { PageHeader, Card, DataTable, Grid, Stat, StatusBadge, Progress, LinkButton, Alert } from "@/components/ui";
import { ActionForm } from "@/components/ActionForm";
import { Field, FormGrid } from "@/components/Fields";
import { MultiChart } from "@/components/Charts";
import { coldRooms, crates, products, purchaseLots, storageLocations, temperatureRecords, warehouses, zones } from "@/db/schema";
import { temperatureAction } from "@/app/actions/stock";
import { coldRoomOccupancy } from "@/services/analytics";
import { loadBalances } from "@/lib/placements";
import { fmtDateTime, fmtKg, fmtMoney } from "@/lib/money";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";
export default async function ColdRoomPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ zone?: string }> }) {
  const { id } = await params; const sp = await searchParams; if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requireModule("warehouses"); const t = await getT(); const base = s.tenant!.baseCurrency;
  const d = await tenantRun(s, async (tx, ctx) => {
    const [r] = await tx.select({ r: coldRooms, wh: warehouses.name }).from(coldRooms).innerJoin(warehouses, eq(warehouses.id, coldRooms.warehouseId)).where(and(eq(coldRooms.id, id), eq(coldRooms.tenantId, ctx.tenantId)));
    if (!r) return null;
    const occ = (await coldRoomOccupancy(tx, ctx)).find((x) => x.id === id)!;
    const zrows = await tx.select().from(zones).where(eq(zones.coldRoomId, id)).orderBy(asc(zones.name));
    const locs = await tx.select().from(storageLocations).where(eq(storageLocations.coldRoomId, id));
    const bal = (await loadBalances(tx, ctx)).filter((b) => b.coldRoomId === id);
    const balLoc = await tx.execute(sql`select id, location_id as "locationId", qty_kg::float8 as kg from inventory_balances where cold_room_id = ${id} and qty_kg > 0`);
    const temps = await tx.select().from(temperatureRecords).where(eq(temperatureRecords.coldRoomId, id)).orderBy(desc(temperatureRecords.recordedAt)).limit(60);
    const cr = await tx.select({ c: crates, product: products.name, lot: purchaseLots.lotNo }).from(crates).leftJoin(products, eq(products.id, crates.productId)).leftJoin(purchaseLots, eq(purchaseLots.id, crates.lotId)).where(and(eq(crates.coldRoomId, id), eq(crates.status, "occupied")));
    return { ...r, occ, zrows, locs, bal, balLoc: balLoc.rows as { id: string; locationId: string | null; kg: number }[], temps, cr };
  });
  if (!d) notFound();
  const { r, occ } = d; const pct = r.capacityKg ? (occ.usedKg / r.capacityKg) * 100 : 0;
  const locZone = new Map(d.locs.map((l) => [l.id, l.zoneId]));
  const zoneKg = (zid: string) => d.balLoc.filter((b) => b.locationId && locZone.get(b.locationId) === zid).reduce((a, b) => a + b.kg, 0);
  const zoneCrates = (zid: string) => d.cr.filter((x) => x.c.locationId && locZone.get(x.c.locationId) === zid).length;
  const selZone = sp.zone;
  const bal = selZone ? d.bal.filter((b) => { const row = d.balLoc.find((x) => x.id === b.id); return row?.locationId && locZone.get(row.locationId) === selZone; }) : d.bal;
  const chart = [...d.temps].reverse().map((x) => ({ at: fmtDateTime(x.recordedAt).slice(5), temperature: x.temperature, humidity: x.humidity }));
  const daysStored = (id: string) => id;
  void daysStored;
  const rate = r.storageCostKgDay ?? s.tenant!.defaultStorageCostKgDay;
  const cold = hasFeature(s, "cold_storage");
  return (
    <>
      <PageHeader title={r.name} subtitle={`${d.wh} · ${t(r.storageType.replaceAll("_", " "))}`} back={{ href: "/app/warehouses", label: "Warehouses & cold rooms" }} actions={can(s, "warehouses.manage") ? <><LinkButton href={`/app/data/cold-rooms/${r.id}`} variant="ghost">{t("Edit")}</LinkButton><LinkButton href={`/app/data/zones/new?coldRoomId=${r.id}`} variant="ghost">+ {t("Zone")}</LinkButton></> : undefined} />
      <Grid cols={4} className="mb-4">
        <Stat label={t("Occupancy")} value={`${pct.toFixed(0)}%`} hint={`${fmtKg(occ.usedKg)} / ${fmtKg(r.capacityKg)}`} tone={pct >= 90 ? "bad" : undefined} />
        <Stat label={t("Temperature")} value={`${r.currentTemp ?? "—"}°C`} hint={`${t("range")} ${r.tempMin ?? "?"}–${r.tempMax ?? "?"}°C`} tone={r.currentTemp !== null && ((r.tempMax !== null && r.currentTemp > r.tempMax) || (r.tempMin !== null && r.currentTemp < r.tempMin)) ? "bad" : undefined} />
        <Stat label={t("Humidity")} value={`${r.currentHumidity ?? "—"}%`} hint={`${t("range")} ${r.humidityMin ?? "?"}–${r.humidityMax ?? "?"}%`} />
        <Stat label={t("Storage cost / kg / day")} value={fmtMoney(rate, base)} hint={r.status} />
      </Grid>
      <Card className="mb-4"><Progress pct={pct} tone="auto" /></Card>
      <Card title={t("Zones")} className="mb-4">
        {d.zrows.length === 0 ? <p className="text-sm text-slate-500">{t("No zones defined.")}</p> : (
          <div className="flex flex-wrap gap-3">
            {d.zrows.map((z) => (
              <Link key={z.id} href={selZone === z.id ? `?` : `?zone=${z.id}`} className={`rounded-lg border-2 px-4 py-3 text-sm ${selZone === z.id ? "border-brand-600 bg-brand-100" : "border-slate-200 hover:border-brand-400"}`}>
                <b>{t("Zone")} {z.name}</b><div className="text-xs text-slate-600">{fmtKg(zoneKg(z.id))} · {zoneCrates(z.id)} {t("crates")}</div>
              </Link>))}
          </div>)}
      </Card>
      <Card title={`${t("Contents")}${selZone ? ` — ${t("filtered by zone")}` : ""}`} pad={false}>
        <DataTable rows={bal} empty="Nothing stored here." cols={[{ key: "lot", label: "Lot", render: (b) => <Link className="text-brand-700 hover:underline" href={`/app/lots/${b.lotId}`}>{b.lotNo}</Link> }, { key: "p", label: "Product", render: (b) => b.product }, { key: "g", label: "Grade", render: (b) => b.grade ?? "—" }, { key: "c", label: "Crate", render: (b) => b.crateCode ?? "—" }, { key: "q", label: "Quantity", align: "end", render: (b) => (b.kind === "finished" ? `${b.units} units · ${fmtKg(b.qtyKg)}` : fmtKg(b.qtyKg)) }, { key: "v", label: "Value", align: "end", render: (b) => fmtMoney(b.value, base) }]} />
      </Card>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card title={t("Stored crates")} pad={false}><DataTable rows={d.cr} empty="No crates here." rowHref={(x) => `/app/crates/${x.c.id}`} cols={[{ key: "c", label: "Crate", render: (x) => x.c.code }, { key: "p", label: "Product", render: (x) => x.product }, { key: "l", label: "Lot", render: (x) => x.lot }, { key: "w", label: "Net", align: "end", render: (x) => fmtKg(x.c.netKg) }]} /></Card>
        <Card title={t("Temperature & humidity log")}>
          {!cold && <Alert tone="info">{t("Temperature tracking is part of the Cold storage feature of your plan.")}</Alert>}
          {cold && (<>
            {can(s, "warehouses.manage") && <ActionForm action={temperatureAction} submit="Record reading" resetOnSuccess className="mb-4"><input type="hidden" name="coldRoomId" value={r.id} /><FormGrid cols={2}><Field label="Temperature (°C)" name="temperature" type="number" required step="0.1" /><Field label="Humidity (%)" name="humidity" type="number" min={0} max={100} /></FormGrid></ActionForm>}
            <MultiChart data={chart} x="at" series={[{ key: "temperature", label: "Temperature °C", color: "#f97d16" }, { key: "humidity", label: "Humidity %", color: "#0e7490" }]} kind="line" height={200} />
            <p className="mt-2 text-xs text-slate-500">{t("Manual readings today. Sensors can post readings to the temperature_records table (see docs/INTEGRATIONS.md).")}</p></>)}
        </Card>
      </div>
    </>
  );
}
