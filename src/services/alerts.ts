import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { coldRooms, notifications, priceTargets, products, temperatureRecords } from "@/db/schema";
import { audit, BizError, getTenant, type Ctx } from "./common";
import { coldRoomOccupancy, fxMap, lotsInStock, marketPriceInfo, recommendations } from "./analytics";
import { fmtKg } from "@/lib/money";

type N = { type: string; severity: "info" | "warning" | "critical"; title: string; body?: string; entityType?: string; entityId?: string; link?: string; dedupeKey: string };

async function emit(tx: Tx, ctx: Ctx, list: N[]) {
  let created = 0;
  for (const n of list) {
    const r = await tx.insert(notifications).values({ tenantId: ctx.tenantId, ...n, body: n.body ?? null, entityType: n.entityType ?? null, entityId: n.entityId ?? null, link: n.link ?? null }).onConflictDoNothing().returning({ id: notifications.id });
    created += r.length;
  }
  return created;
}
const rows = async <T>(tx: Tx, q: ReturnType<typeof sql>) => (await tx.execute(q)).rows as T[];

/**
 * Rule-based alert engine (no AI). Idempotent thanks to dedupe keys. Called from the dashboard (throttled) and /api/cron/alerts.
 * External channels (e-mail / WhatsApp) can subscribe to inserted notifications — see docs/INTEGRATIONS.md.
 */
export async function generateAlerts(tx: Tx, ctx: Ctx): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const out: N[] = [];
  const lots = await lotsInStock(tx, ctx);
  for (const l of lots) {
    if (l.daysToDeadline !== null && l.daysToDeadline <= 7) {
      out.push({ type: "storage_deadline", severity: l.daysToDeadline < 0 ? "critical" : "warning", title: l.daysToDeadline < 0 ? `${l.lotNo} (${l.productName}) is past its storage deadline` : `${l.lotNo} (${l.productName}) reaches its storage deadline in ${l.daysToDeadline} day(s)`, body: `${fmtKg(l.qtyKg)} in stock. Sell, process or inspect.`, entityType: "lot", entityId: l.lotId, link: `/app/lots/${l.lotId}`, dedupeKey: `deadline:${l.lotId}:${l.daysToDeadline < 0 ? "over" : l.daysToDeadline <= 3 ? "d3" : "d7"}` });
    }
    const since = l.lastInspectionAt ? Math.floor((Date.now() - new Date(l.lastInspectionAt).getTime()) / 86400000) : l.ageDays;
    if (since >= 14) out.push({ type: "inspection", severity: "info", title: `${l.lotNo} (${l.productName}) requires quality inspection`, body: `Last inspection ${l.lastInspectionAt ? since + " days ago" : "never (only reception check)"}.`, entityType: "lot", entityId: l.lotId, link: `/app/lots/${l.lotId}`, dedupeKey: `inspect:${l.lotId}:${Math.floor(since / 14)}` });
  }
  const rooms = await coldRoomOccupancy(tx, ctx);
  for (const r of rooms) {
    const pct = r.capacityKg > 0 ? (r.usedKg / r.capacityKg) * 100 : 0;
    if (pct >= 90) out.push({ type: "capacity", severity: pct >= 100 ? "critical" : "warning", title: `${r.name} is ${pct.toFixed(0)}% full`, body: `${fmtKg(r.usedKg)} of ${fmtKg(r.capacityKg)}`, entityType: "cold_room", entityId: r.id, link: `/app/warehouses/${r.id}`, dedupeKey: `capacity:${r.id}:${day}` });
    if (r.currentTemp !== null && ((r.tempMax !== null && r.currentTemp > r.tempMax) || (r.tempMin !== null && r.currentTemp < r.tempMin))) out.push({ type: "temperature", severity: "critical", title: `${r.name}: temperature ${r.currentTemp}°C outside ${r.tempMin ?? "?"}–${r.tempMax ?? "?"}°C`, entityType: "cold_room", entityId: r.id, link: `/app/warehouses/${r.id}`, dedupeKey: `temp:${r.id}:${r.currentTemp}:${day}` });
    if (r.currentHumidity !== null && ((r.humidityMax !== null && r.currentHumidity > r.humidityMax) || (r.humidityMin !== null && r.currentHumidity < r.humidityMin))) out.push({ type: "humidity", severity: "warning", title: `${r.name}: humidity ${r.currentHumidity}% outside ${r.humidityMin ?? "?"}–${r.humidityMax ?? "?"}%`, entityType: "cold_room", entityId: r.id, link: `/app/warehouses/${r.id}`, dedupeKey: `hum:${r.id}:${r.currentHumidity}:${day}` });
  }
  for (const c of await rows<{ id: string; code: string; status: string }>(tx, sql`select id, code, status from crates where tenant_id = ${ctx.tenantId} and status in ('lost','damaged')`))
    out.push({ type: c.status === "lost" ? "crate_missing" : "crate_damaged", severity: c.status === "lost" ? "warning" : "info", title: `Crate ${c.code} is ${c.status}`, entityType: "crate", entityId: c.id, link: `/app/crates/${c.id}`, dedupeKey: `crate:${c.id}:${c.status}` });
  for (const p of await rows<{ id: string; ref: string; due: string; name: string; left: number }>(tx, sql`select p.id, p.reference as ref, p.due_date::text as due, s.name, (p.total_amount_base - p.paid_base)::float8 as "left" from purchases p join suppliers s on s.id = p.supplier_id where p.tenant_id = ${ctx.tenantId} and p.status <> 'cancelled' and p.payment_status <> 'paid' and p.due_date is not null and p.due_date <= current_date + 3`)) {
    const late = p.due < day;
    out.push({ type: "supplier_payment", severity: late ? "critical" : "warning", title: `${late ? "Overdue" : "Due soon"}: ${p.ref} to ${p.name}`, body: `Outstanding ${p.left.toFixed(3)} due ${p.due}`, entityType: "purchase", entityId: p.id, link: `/app/purchases/${p.id}`, dedupeKey: `supplierpay:${p.id}:${late ? "late" : "due"}` });
  }
  for (const i of await rows<{ id: string; ref: string; due: string; name: string; left: number }>(tx, sql`select i.id, i.reference as ref, i.due_date::text as due, c.name, (i.total_base - i.paid_base)::float8 as "left" from invoices i join customers c on c.id = i.customer_id where i.tenant_id = ${ctx.tenantId} and i.status in ('unpaid','partial') and i.due_date < current_date`))
    out.push({ type: "customer_payment", severity: "warning", title: `Overdue invoice ${i.ref} from ${i.name}`, body: `Outstanding ${i.left.toFixed(3)} was due ${i.due}`, entityType: "invoice", entityId: i.id, link: `/app/sales`, dedupeKey: `custpay:${i.id}` });
  // unusually high loss rate per lot (>5% of accepted)
  for (const l of await rows<{ lotId: string; lotNo: string; lossKg: number; accepted: number }>(tx, sql`
    select l.id as "lotId", l.lot_no as "lotNo", l.accepted_kg::float8 as accepted, (coalesce((select sum(-qty_kg) from inventory_transactions t where t.lot_id = l.id and t.type in ('loss','damage')),0) + coalesce((select sum(kg) from processing_lines pl where pl.lot_id = l.id and pl.direction in ('loss','damaged')),0))::float8 as "lossKg"
    from purchase_lots l where l.tenant_id = ${ctx.tenantId} and l.accepted_kg > 0`)) {
    const pct = (l.lossKg / l.accepted) * 100;
    if (pct >= 5) out.push({ type: "high_loss", severity: pct >= 10 ? "critical" : "warning", title: `High losses on ${l.lotNo}: ${pct.toFixed(1)}% of accepted quantity`, body: `${fmtKg(l.lossKg)} lost`, entityType: "lot", entityId: l.lotId, link: `/app/lots/${l.lotId}`, dedupeKey: `loss:${l.lotId}:${pct >= 10 ? 10 : 5}` });
  }
  out.push(...(await priceTargetAlerts(tx, ctx)));
  const n = await emit(tx, ctx, out);
  return n;
}

export async function priceTargetAlerts(tx: Tx, ctx: Ctx): Promise<N[]> {
  const targets = await tx.select({ t: priceTargets, name: products.name }).from(priceTargets).innerJoin(products, eq(products.id, priceTargets.productId)).where(and(eq(priceTargets.tenantId, ctx.tenantId), eq(priceTargets.active, true)));
  if (!targets.length) return [];
  const fx = await fxMap(tx, ctx);
  const info = await marketPriceInfo(tx, ctx);
  const out: N[] = [];
  for (const { t, name } of targets) {
    const p = info.get(t.productId); const rate = fx.get(t.currency);
    if (!p || !rate) continue;
    const targetBase = t.targetPricePerKg * rate;
    if (p.priceKg >= targetBase) out.push({ type: "price_target", severity: "info", title: `${name}: market price reached your target`, body: `${(p.priceKg / rate).toFixed(3)} ${t.currency}/kg ≥ target ${t.targetPricePerKg} ${t.currency}/kg (price of ${p.date})`, entityType: "product", entityId: t.productId, link: `/app/market`, dedupeKey: `target:${t.id}:${p.date}:${Math.round(p.priceKg * 1000)}` });
  }
  return out;
}

export async function recordTemperature(tx: Tx, ctx: Ctx, i: { coldRoomId: string; temperature: number; humidity?: number | null }) {
  const [r] = await tx.select().from(coldRooms).where(and(eq(coldRooms.id, i.coldRoomId), eq(coldRooms.tenantId, ctx.tenantId)));
  if (!r) throw new BizError("Cold room not found");
  if (i.temperature < -60 || i.temperature > 60) throw new BizError("Temperature out of plausible range");
  if (i.humidity != null && (i.humidity < 0 || i.humidity > 100)) throw new BizError("Humidity must be between 0 and 100");
  await tx.insert(temperatureRecords).values({ tenantId: ctx.tenantId, coldRoomId: r.id, temperature: i.temperature, humidity: i.humidity ?? null, source: "manual", recordedBy: ctx.userId });
  await tx.update(coldRooms).set({ currentTemp: i.temperature, currentHumidity: i.humidity ?? r.currentHumidity }).where(eq(coldRooms.id, r.id));
  await audit(tx, ctx, "record", "temperature", r.id, null, i);
  await generateAlerts(tx, ctx);
}

export async function throttledAlerts(tx: Tx, ctx: Ctx, minutes = 10) {
  const t = await getTenant(tx, ctx);
  const last = (t.settings as { lastAlertRun?: string }).lastAlertRun;
  if (last && Date.now() - new Date(last).getTime() < minutes * 60000) return 0;
  const n = await generateAlerts(tx, ctx);
  await tx.execute(sql`update tenants set settings = jsonb_set(settings, '{lastAlertRun}', to_jsonb(${new Date().toISOString()}::text)) where id = ${ctx.tenantId}`);
  return n;
}
void recommendations;
