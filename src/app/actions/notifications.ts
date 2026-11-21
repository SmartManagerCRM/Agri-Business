"use server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { notifications } from "@/db/schema";
import { defineAction, zOptId } from "@/lib/action";
import { generateAlerts } from "@/services/alerts";

export const markReadAction = defineAction(z.object({ id: zOptId }), { revalidate: ["/app/notifications", "/app"] }, async (i, tx, ctx) => {
  await tx.update(notifications).set({ readAt: new Date() }).where(and(eq(notifications.tenantId, ctx.tenantId), isNull(notifications.readAt), ...(i.id ? [eq(notifications.id, i.id)] : [])));
  return {};
});
export const refreshAlertsAction = defineAction(z.object({}), { revalidate: ["/app/notifications"] }, async (_i, tx, ctx) => { const n = await generateAlerts(tx, ctx); return { message: `${n} new alert(s)` }; });
