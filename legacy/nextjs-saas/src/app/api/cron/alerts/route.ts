import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import { withBypass, withTenant } from "@/db";
import { generateAlerts } from "@/services/alerts";

export const dynamic = "force-dynamic";

/** Scheduled alert generation for every active tenant. Call with `Authorization: Bearer $CRON_SECRET` (cron, Cloudflare Cron Trigger, GitHub Action…). */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (secret.length < 16 || given.length !== secret.length || !timingSafeEqual(Buffer.from(given), Buffer.from(secret))) return new NextResponse("Unauthorized", { status: 401 });
  const ids = await withBypass(async (tx) => ((await tx.execute(sql`select id from tenants where status in ('trial','active')`)).rows as { id: string }[]).map((r) => r.id));
  let created = 0;
  for (const id of ids) created += await withTenant(id, (tx) => generateAlerts(tx, { tenantId: id, userId: null, userName: "system" }));
  return NextResponse.json({ tenants: ids.length, created });
}
