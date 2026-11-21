import { describe, it, expect, beforeAll } from "vitest";
import { newTenant, baseData } from "./helpers";
import { createPurchase, receiveLot } from "@/services/purchasing";
import { answerRuleBased } from "@/services/assistant";
import { DICTS } from "@/lib/i18n";
import { effectivePermissions, SYSTEM_ROLES } from "@/lib/permissions";

describe("assistant (rule-based, read-only, tenant data)", () => {
  let t: Awaited<ReturnType<typeof newTenant>>;
  beforeAll(async () => {
    t = await newTenant(); const d = await baseData(t);
    const { lot } = await t.run((tx) => createPurchase(tx, t.ctx, { supplierId: d.supplier.id, productId: d.apples.id, purchaseDate: "2026-01-01", quantityKg: 2500, pricePerKg: 1, currency: "TND" }));
    await t.run((tx) => receiveLot(tx, t.ctx, { lotId: lot.id, receivedKg: 2500, acceptedKg: 2500 }));
  });
  const ask = (q: string) => t.run((tx) => answerRuleBased(tx, t.ctx, q));
  it("answers stock, cost, simulation and no-price margin questions from real data", async () => {
    expect((await ask("How many tons of apples do I currently have?")).answer).toContain("2.5 t");
    expect((await ask("What is the current acquisition cost of my apples?")).answer).toContain("1.000 TND/kg");
    expect((await ask("What will be my profit if I sell all my apples at 5 TND/kg?")).answer).toContain("10,000.000 TND");
    expect((await ask("Which products have the highest potential margins?")).answer).toMatch(/No market prices/);
    expect((await ask("Where are my apples stored?")).answer).toContain("Receiving area");
  });
  it("other tenants' products are invisible", async () => {
    const o = await newTenant(); await baseData(o);
    expect((await o.run((tx) => answerRuleBased(tx, o.ctx, "How many tons of apples do I currently have?"))).answer).toMatch(/no apples/i);
  });
});
describe("i18n & permissions", () => {
  it("fr/ar cover navigation", () => { for (const k of ["Dashboard", "Suppliers", "Plastic crates", "Inventory"]) { expect(DICTS.fr[k]).toBeTruthy(); expect(DICTS.ar[k]).toBeTruthy(); } });
  it("roles: operator cannot see finance; manage implies view", () => {
    const op = effectivePermissions(SYSTEM_ROLES.warehouse_operator.permissions);
    expect(op.has("finance.view")).toBe(false); expect(op.has("crates.manage")).toBe(true);
    expect(effectivePermissions(["sales.manage"]).has("sales.view")).toBe(true);
    expect(effectivePermissions(SYSTEM_ROLES.owner.permissions, [], ["finance.manage"]).has("finance.manage")).toBe(false);
  });
});
