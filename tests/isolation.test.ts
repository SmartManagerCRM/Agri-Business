import { describe, it, expect } from "vitest";
import { newTenant, baseData } from "./helpers";
import { withTenant, getDb } from "@/db";
import { products, suppliers, inventoryBalances } from "@/db/schema";
import { createPurchase, receiveLot } from "@/services/purchasing";
import { sql } from "drizzle-orm";

describe("tenant isolation (Postgres RLS)", () => {
  it("a tenant never sees or writes another tenant's rows, even with unfiltered queries", async () => {
    const a = await newTenant("A"), b = await newTenant("B");
    const da = await baseData(a), db_ = await baseData(b);
    const { lot } = await a.run((tx) => createPurchase(tx, a.ctx, { supplierId: da.supplier.id, productId: da.oranges.id, purchaseDate: "2026-01-01", quantityKg: 10, pricePerKg: 1, currency: "TND" }));
    await a.run((tx) => receiveLot(tx, a.ctx, { lotId: lot.id, receivedKg: 10, acceptedKg: 10 }));
    // unfiltered selects only return own rows
    const pa = await a.run((tx) => tx.select().from(products)); const pb = await b.run((tx) => tx.select().from(products));
    expect(pa.every((p) => p.tenantId === a.ctx.tenantId)).toBe(true); expect(pb.every((p) => p.tenantId === b.ctx.tenantId)).toBe(true);
    expect((await b.run((tx) => tx.select().from(inventoryBalances))).length).toBe(0);
    // B cannot read A's supplier by id
    expect(await b.run((tx) => tx.select().from(suppliers).where(sql`id = ${da.supplier.id}`))).toHaveLength(0);
    // B cannot insert rows for A
    await expect(b.run((tx) => tx.insert(suppliers).values({ tenantId: a.ctx.tenantId, name: "evil" }))).rejects.toThrow();
    // B cannot update/delete A's rows
    await b.run((tx) => tx.update(products).set({ name: "hacked" }));
    expect((await a.run((tx) => tx.select().from(products))).some((p) => p.name === "hacked")).toBe(false);
    await b.run((tx) => tx.delete(products));
    expect((await a.run((tx) => tx.select().from(products))).length).toBeGreaterThan(0);
    // services refuse cross-tenant ids
    await expect(b.run((tx) => createPurchase(tx, b.ctx, { supplierId: da.supplier.id, productId: db_.oranges.id, purchaseDate: "2026-01-01", quantityKg: 10, pricePerKg: 1, currency: "TND" }))).rejects.toThrow(/Supplier not found/);
    // no tenant context at all → nothing visible
    const none = await getDb().transaction(async (tx) => tx.select().from(products));
    expect(none).toHaveLength(0);
    void withTenant;
  });
});
