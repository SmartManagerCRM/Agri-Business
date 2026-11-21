import Link from "next/link";
import { eq, sql } from "drizzle-orm";
import { requireModule, tenantRun, can } from "@/lib/auth";
import { PageHeader, Card, LinkButton, Progress, StatusBadge, Grid, Stat } from "@/components/ui";
import { warehouses, zones } from "@/db/schema";
import { coldRoomOccupancy } from "@/services/analytics";
import { fmtKg, fmtTons } from "@/lib/money";
import { getT } from "@/lib/i18n/server";
import clsx from "clsx";

export const dynamic = "force-dynamic";
export default async function WarehousesPage() {
  const s = await requireModule("warehouses"); const t = await getT();
  const d = await tenantRun(s, async (tx, ctx) => {
    const zrows = await tx.execute(sql`select z.cold_room_id as "roomId", z.id, z.name, coalesce((select sum(b.qty_kg) from inventory_balances b join storage_locations l on l.id = b.location_id where l.zone_id = z.id),0)::float8 as kg from zones z where z.tenant_id = ${ctx.tenantId} order by z.name`);
    return { wh: await tx.select().from(warehouses).where(eq(warehouses.tenantId, ctx.tenantId)), rooms: await coldRoomOccupancy(tx, ctx), zones: zrows.rows as { roomId: string; id: string; name: string; kg: number }[] };
  });
  const cap = d.rooms.reduce((a, r) => a + r.capacityKg, 0), used = d.rooms.reduce((a, r) => a + r.usedKg, 0);
  const w = can(s, "warehouses.manage");
  void zones;
  return (
    <>
      <PageHeader title="Warehouses & cold rooms" actions={w ? <><LinkButton href="/app/data/warehouses/new">+ {t("Warehouse")}</LinkButton><LinkButton href="/app/data/cold-rooms/new" variant="ghost">+ {t("Cold room")}</LinkButton><LinkButton href="/app/data/zones/new" variant="ghost">+ {t("Zone")}</LinkButton><LinkButton href="/app/data/racks/new" variant="ghost">+ {t("Rack")}</LinkButton></> : undefined} />
      <Grid cols={4} className="mb-4"><Stat label={t("Total capacity")} value={fmtTons(cap)} /><Stat label={t("Occupied")} value={fmtTons(used)} hint={`${cap ? ((used / cap) * 100).toFixed(0) : 0}%`} /><Stat label={t("Available")} value={fmtTons(Math.max(0, cap - used))} tone="good" /><Stat label={t("Cold rooms")} value={d.rooms.length} /></Grid>
      {d.wh.length === 0 && <Card><p className="text-sm text-slate-600">{t("No warehouses yet.")} <Link href="/app/data/warehouses/new" className="text-brand-700 underline">{t("Create your first warehouse")}</Link></p></Card>}
      <div className="space-y-5">
        {d.wh.map((wh) => {
          const rooms = d.rooms.filter((r) => r.warehouseId === wh.id);
          return (
            <Card key={wh.id} title={<span>🏭 {wh.name} <span className="text-xs font-normal text-slate-500">{wh.code}{wh.branch ? ` · ${wh.branch}` : ""}</span></span>}>
              {rooms.length === 0 ? <p className="text-sm text-slate-500">{t("No cold rooms in this warehouse.")}</p> : (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {rooms.map((r) => {
                    const pct = r.capacityKg ? (r.usedKg / r.capacityKg) * 100 : 0;
                    const tempBad = r.currentTemp !== null && ((r.tempMax !== null && r.currentTemp > r.tempMax) || (r.tempMin !== null && r.currentTemp < r.tempMin));
                    const rz = d.zones.filter((z) => z.roomId === r.id);
                    return (
                      <Link key={r.id} href={`/app/warehouses/${r.id}`} className={clsx("block rounded-xl border-2 p-4 transition hover:shadow-md", tempBad ? "border-red-400 bg-red-50" : r.status !== "operational" ? "border-amber-300 bg-amber-50" : "border-brand-200 bg-brand-50/40 hover:border-brand-500")}>
                        <div className="flex items-center justify-between"><b>{r.name}</b><StatusBadge value={r.status} /></div>
                        <div className="mt-3"><Progress pct={pct} tone="auto" /><div className="mt-1 flex justify-between text-xs text-slate-600"><span>{fmtKg(r.usedKg)} / {fmtKg(r.capacityKg)}</span><b>{pct.toFixed(0)}%</b></div></div>
                        <div className="mt-2 flex gap-4 text-xs"><span className={tempBad ? "font-bold text-red-600" : ""}>🌡 {r.currentTemp ?? "—"}°C <span className="text-slate-400">({r.tempMin ?? "?"}–{r.tempMax ?? "?"})</span></span><span>💧 {r.currentHumidity ?? "—"}%</span><span>▣ {r.crates}</span></div>
                        {rz.length > 0 && <div className="mt-3 flex flex-wrap gap-1.5">{rz.map((z) => <span key={z.id} className={clsx("rounded px-2 py-1 text-[11px] font-medium", z.kg > 0 ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-600")}>{t("Zone")} {z.name}{z.kg > 0 ? ` · ${Math.round(z.kg)} kg` : ""}</span>)}</div>}
                      </Link>
                    );
                  })}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </>
  );
}
