import { withBypass, withTenant, type Tx } from "@/db";
import { provisionTenant } from "@/services/tenants";
import type { Ctx } from "@/services/common";
import { coldRooms, crateTypes, products, suppliers, customers, warehouses, grades, packagingFormats } from "@/db/schema";
import { eq, and } from "drizzle-orm";

let n = 0;
export async function newTenant(name = "Test Co", currency = "TND") {
  const tag = `${Date.now()}${n++}${Math.floor(Math.random() * 1e5)}`;
  const { tenant, owner } = await withBypass((tx) => provisionTenant(tx, { companyName: `${name} ${tag}`, ownerName: "Owner", email: `owner${tag}@test.io`, password: "StrongPass123", currency }));
  const ctx: Ctx = { tenantId: tenant.id, userId: owner.id, userName: "Owner" };
  return { tenant, owner, ctx, run: <T>(fn: (tx: Tx) => Promise<T>) => withTenant(tenant.id, fn) };
}

export async function baseData(t: Awaited<ReturnType<typeof newTenant>>) {
  return t.run(async (tx) => {
    const [supplier] = await tx.insert(suppliers).values({ tenantId: t.ctx.tenantId, name: "Farmer Ali" }).returning();
    const [customer] = await tx.insert(customers).values({ tenantId: t.ctx.tenantId, name: "Wholesale Market" }).returning();
    const [oranges] = await tx.insert(products).values({ tenantId: t.ctx.tenantId, name: "Oranges", sku: "ORA", maxStorageDays: 60 }).returning();
    const [apples] = await tx.insert(products).values({ tenantId: t.ctx.tenantId, name: "Apples", sku: "APP" }).returning();
    const [wh] = await tx.insert(warehouses).values({ tenantId: t.ctx.tenantId, name: "Warehouse 01", code: "W01" }).returning();
    const [cr1] = await tx.insert(coldRooms).values({ tenantId: t.ctx.tenantId, warehouseId: wh.id, name: "Cold Room 01", capacityKg: 50000, tempMin: 2, tempMax: 6, humidityMin: 85, humidityMax: 95, storageCostKgDay: 0.002 }).returning();
    const [cr2] = await tx.insert(coldRooms).values({ tenantId: t.ctx.tenantId, warehouseId: wh.id, name: "Cold Room 02", capacityKg: 20000 }).returning();
    const [ct] = await tx.insert(crateTypes).values({ tenantId: t.ctx.tenantId, name: "Standard 20kg", maxKg: 20 }).returning();
    const gs = await tx.select().from(grades).where(eq(grades.tenantId, t.ctx.tenantId));
    const g = Object.fromEntries(gs.map((x) => [x.code, x]));
    const [f5] = await tx.select().from(packagingFormats).where(and(eq(packagingFormats.tenantId, t.ctx.tenantId), eq(packagingFormats.netKg, 5)));
    return { supplier, customer, oranges, apples, wh, cr1, cr2, ct, g, f5 };
  });
}
