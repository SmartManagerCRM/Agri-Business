import { and, asc, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import * as S from "@/db/schema";
import { CURRENCIES } from "./money";
import type { Ctx } from "@/services/common";
import { createExpense, EXPENSE_CATEGORIES, setExchangeRate } from "@/services/finance";
import { BizError, getTenant } from "@/services/common";
import { generateAlerts } from "@/services/alerts";
import type { Opt } from "@/components/Fields";

export type OptionSource = "categories" | "products" | "grades" | "gradeCodes" | "formatNames" | "warehouses" | "coldRooms" | "zones" | "racks" | "packagingMaterials" | "suppliers" | "customers" | "crateTypes" | "currencies" | "lots";

export interface EntityField {
  name: string; label: string;
  type: "text" | "number" | "textarea" | "select" | "date" | "checkbox" | "email" | "tel" | "multi" | "image";
  required?: boolean; options?: string[] | Opt[]; source?: OptionSource; min?: number; max?: number; step?: number; default?: string | number | boolean; help?: string; span?: 2 | 3;
  /** column shown in the list */ list?: boolean; render?: "money" | "kg" | "date" | "bool" | "badge" | "number";
}
export interface Entity {
  key: string; title: string; singular: string; table: keyof typeof S; module: "products" | "suppliers" | "customers" | "crates" | "warehouses" | "packaging" | "market" | "finance";
  feature?: string; fields: EntityField[]; searchKeys: string[]; order?: string; canDelete?: boolean; nameKey?: string;
  create?: (tx: Tx, ctx: Ctx, v: Record<string, unknown>) => Promise<{ id: string }>;
  after?: (tx: Tx, ctx: Ctx, row: Record<string, unknown>, isNew: boolean) => Promise<void>;
  immutable?: boolean; // no edit page (e.g., ledger-like data)
  help?: string; link?: { href: string; label: string };
}

const f = (name: string, label: string, type: EntityField["type"] = "text", o: Partial<EntityField> = {}): EntityField => ({ name, label, type, ...o });
const country = f("country", "Country");

export const ENTITIES: Record<string, Entity> = {
  categories: { key: "categories", title: "Categories", singular: "Category", table: "categories", module: "products", searchKeys: ["name"], canDelete: true, fields: [f("name", "Name", "text", { required: true, list: true }), f("description", "Description", "textarea", { list: true, span: 2 })] },
  products: {
    key: "products", title: "Products", singular: "Product", table: "products", module: "products", searchKeys: ["name", "sku", "origin"], canDelete: false,
    help: "Storage conditions are recommendations that drive alerts and storage decisions. Not every product should be frozen — choose the right storage type.",
    fields: [
      f("name", "Product name", "text", { required: true, list: true }), f("sku", "SKU", "text", { required: true, list: true }),
      f("categoryId", "Category", "select", { source: "categories" }), f("defaultVariety", "Variety (default)", "text"), f("origin", "Origin", "text", { list: true }),
      f("storageType", "Storage type", "select", { required: true, options: ["refrigerated", "frozen", "controlled_atmosphere", "ambient"], default: "refrigerated", list: true, render: "badge" }),
      f("unit", "Unit of measurement", "select", { required: true, options: ["kg", "ton", "crate", "carton"], default: "kg" }), f("purchaseUnit", "Purchase unit", "select", { required: true, options: ["kg", "ton", "crate"], default: "kg" }), f("sellingUnit", "Selling unit", "select", { required: true, options: ["kg", "ton", "carton", "crate"], default: "kg" }),
      f("tempMin", "Storage temp. min (°C)", "number", { step: 0.5 }), f("tempMax", "Storage temp. max (°C)", "number", { step: 0.5 }),
      f("humidityMin", "Humidity min (%)", "number", { min: 0, max: 100 }), f("humidityMax", "Humidity max (%)", "number", { min: 0, max: 100 }),
      f("maxStorageDays", "Max storage duration (days)", "number", { min: 0, list: true, render: "number" }), f("monthlyDeteriorationPct", "Expected deterioration (% / month)", "number", { min: 0, max: 100, help: "Used by the storage-economics estimate." }),
      f("qualityGrades", "Quality grades", "multi", { source: "gradeCodes", span: 2 }), f("packagingFormats", "Packaging formats", "multi", { source: "formatNames", span: 2 }),
      f("imageUrl", "Product image", "image", { span: 2 }), f("notes", "Notes", "textarea", { span: 2 }), f("active", "Active", "checkbox", { default: true }),
    ],
    link: { href: "/app/data/varieties", label: "Manage varieties" },
  },
  varieties: { key: "varieties", title: "Varieties", singular: "Variety", table: "varieties", module: "products", searchKeys: ["name"], canDelete: true, fields: [f("productId", "Product", "select", { required: true, source: "products", list: true }), f("name", "Variety", "text", { required: true, list: true }), f("notes", "Notes", "textarea", { span: 2 })] },
  grades: { key: "grades", title: "Quality grades", singular: "Grade", table: "grades", module: "products", searchKeys: ["code", "name"], canDelete: false, fields: [f("code", "Code", "text", { required: true, list: true }), f("name", "Name", "text", { required: true, list: true }), f("rank", "Rank (1 = best)", "number", { required: true, default: 1, list: true, render: "number" }), f("isRejected", "Is a rejection grade", "checkbox", { list: true, render: "bool" })] },
  "packaging-formats": { key: "packaging-formats", title: "Packaging formats", singular: "Packaging format", table: "packagingFormats", module: "products", searchKeys: ["name"], canDelete: false, fields: [f("name", "Name", "text", { required: true, list: true }), f("netKg", "Net weight (kg)", "number", { required: true, min: 0.001, list: true, render: "kg" }), f("packagingType", "Type", "select", { required: true, options: ["carton", "bag", "crate", "net", "tray", "other"], default: "carton", list: true }), f("active", "Active", "checkbox", { default: true, list: true, render: "bool" })] },
  suppliers: {
    key: "suppliers", title: "Suppliers", singular: "Supplier", table: "suppliers", module: "suppliers", searchKeys: ["name", "companyName", "phone", "country"], canDelete: false,
    fields: [f("name", "Supplier name", "text", { required: true, list: true }), f("companyName", "Company", "text", { list: true }), f("contactPerson", "Contact person", "text"), f("phone", "Telephone", "tel", { list: true }), f("email", "Email", "email"), f("address", "Address", "text", { span: 2 }), country, f("taxId", "Tax identification", "text"), f("bankInfo", "Bank information", "textarea", { span: 2 }), f("paymentTermsDays", "Payment terms (days)", "number", { min: 0, default: 0 }), f("productsSupplied", "Products supplied", "text", { span: 2 }), f("notes", "Notes", "textarea", { span: 2 }), f("active", "Active", "checkbox", { default: true })],
  },
  customers: {
    key: "customers", title: "Customers", singular: "Customer", table: "customers", module: "customers", searchKeys: ["name", "companyName", "phone", "country"], canDelete: false,
    fields: [f("name", "Customer name", "text", { required: true, list: true }), f("companyName", "Company", "text", { list: true }), f("customerType", "Type", "select", { required: true, options: ["local", "wholesale", "export"], default: "local", list: true, render: "badge" }), f("phone", "Phone", "tel", { list: true }), f("email", "Email", "email"), f("address", "Address", "text", { span: 2 }), country, f("taxId", "Tax information", "text"), f("paymentTermsDays", "Payment terms (days)", "number", { min: 0, default: 0 }), f("notes", "Notes", "textarea", { span: 2 }), f("active", "Active", "checkbox", { default: true })],
  },
  "crate-types": { key: "crate-types", title: "Crate types", singular: "Crate type", table: "crateTypes", module: "crates", feature: "crates", searchKeys: ["name"], canDelete: false, fields: [f("name", "Name", "text", { required: true, list: true }), f("maxKg", "Maximum capacity (kg)", "number", { required: true, min: 0.1, list: true, render: "kg" }), f("tareKg", "Empty weight (kg)", "number", { min: 0, default: 0, list: true, render: "kg" }), f("unitValue", "Asset value per crate", "number", { min: 0, default: 0, list: true, render: "money" }), f("notes", "Notes", "textarea", { span: 2 })] },
  warehouses: {
    key: "warehouses", title: "Warehouses", singular: "Warehouse", table: "warehouses", module: "warehouses", searchKeys: ["name", "code"], canDelete: false,
    fields: [f("name", "Name", "text", { required: true, list: true }), f("code", "Code", "text", { required: true, list: true }), f("branch", "Branch", "text", { list: true }), f("address", "Address", "text", { span: 2 }), f("active", "Active", "checkbox", { default: true, list: true, render: "bool" })],
    create: async (tx, ctx, v) => {
      const [t] = await tx.select().from(S.tenants).where(eq(S.tenants.id, ctx.tenantId));
      const [plan] = t.planId ? await tx.select().from(S.plans).where(eq(S.plans.id, t.planId)) : [];
      const max = plan?.limits?.maxWarehouses;
      if (max !== null && max !== undefined) {
        const n = (await tx.select({ id: S.warehouses.id }).from(S.warehouses).where(eq(S.warehouses.tenantId, ctx.tenantId))).length;
        if (n >= max) throw new BizError(`Your plan allows ${max} warehouse(s). Upgrade to add more.`);
      }
      const [r] = await tx.insert(S.warehouses).values({ ...(v as { name: string; code: string }), tenantId: ctx.tenantId } as typeof S.warehouses.$inferInsert).returning({ id: S.warehouses.id });
      return r;
    },
  },
  "cold-rooms": {
    key: "cold-rooms", title: "Cold rooms", singular: "Cold room", table: "coldRooms", module: "warehouses", searchKeys: ["name"], canDelete: false,
    fields: [f("warehouseId", "Warehouse", "select", { required: true, source: "warehouses", list: true }), f("name", "Name", "text", { required: true, list: true }), f("storageType", "Storage type", "select", { required: true, options: ["refrigerated", "frozen", "controlled_atmosphere", "ambient"], default: "refrigerated" }), f("capacityKg", "Capacity (kg)", "number", { required: true, min: 0, list: true, render: "kg", help: "e.g. 50 tons = 50000" }),
      f("tempMin", "Temperature min (°C)", "number", { step: 0.5 }), f("tempMax", "Temperature max (°C)", "number", { step: 0.5 }), f("humidityMin", "Humidity min (%)", "number", { min: 0, max: 100 }), f("humidityMax", "Humidity max (%)", "number", { min: 0, max: 100 }),
      f("status", "Operational status", "select", { required: true, options: ["operational", "maintenance", "offline"], default: "operational", list: true, render: "badge" }), f("storageCostKgDay", "Storage cost per kg per day", "number", { min: 0, help: "Electricity/ops cost used for storage-cost accrual. Falls back to the company default." }), f("sensorId", "IoT sensor ID (future)", "text", { help: "Reserved for future sensor integration." })],
    after: async (tx, ctx, row, isNew) => {
      if (!isNew) return;
      await tx.insert(S.storageLocations).values({ tenantId: ctx.tenantId, coldRoomId: row.id as string, label: `${row.name} / General` }).onConflictDoNothing();
    },
  },
  zones: {
    key: "zones", title: "Zones", singular: "Zone", table: "zones", module: "warehouses", searchKeys: ["name"], canDelete: true, fields: [f("coldRoomId", "Cold room", "select", { required: true, source: "coldRooms", list: true }), f("name", "Zone name", "text", { required: true, list: true })],
    after: async (tx, ctx, row, isNew) => {
      if (!isNew) return;
      const [cr] = await tx.select().from(S.coldRooms).where(eq(S.coldRooms.id, row.coldRoomId as string));
      await tx.insert(S.storageLocations).values({ tenantId: ctx.tenantId, coldRoomId: cr.id, zoneId: row.id as string, label: `${cr.name} / Zone ${row.name}` }).onConflictDoNothing();
    },
  },
  racks: {
    key: "racks", title: "Racks", singular: "Rack", table: "racks", module: "warehouses", searchKeys: ["name"], canDelete: true, fields: [f("zoneId", "Zone", "select", { required: true, source: "zones", list: true }), f("name", "Rack name", "text", { required: true, list: true }), f("shelves", "Shelves", "number", { required: true, min: 1, default: 1, list: true, render: "number" })],
    after: async (tx, ctx, row, isNew) => {
      if (!isNew) return;
      const [z] = await tx.select().from(S.zones).where(eq(S.zones.id, row.zoneId as string));
      const [cr] = await tx.select().from(S.coldRooms).where(eq(S.coldRooms.id, z.coldRoomId));
      const shelves = Number(row.shelves ?? 1);
      await tx.insert(S.storageLocations).values({ tenantId: ctx.tenantId, coldRoomId: cr.id, zoneId: z.id, rackId: row.id as string, label: `${cr.name} / Zone ${z.name} / Rack ${row.name}` }).onConflictDoNothing();
      for (let sh = 1; sh <= Math.min(shelves, 30); sh++) if (shelves > 1) await tx.insert(S.storageLocations).values({ tenantId: ctx.tenantId, coldRoomId: cr.id, zoneId: z.id, rackId: row.id as string, shelf: String(sh), label: `${cr.name} / Zone ${z.name} / Rack ${row.name} / Shelf ${sh}` }).onConflictDoNothing();
    },
  },
  "packaging-materials": { key: "packaging-materials", title: "Packaging materials", singular: "Packaging material", table: "packagingMaterials", module: "packaging", feature: "packaging", searchKeys: ["name"], canDelete: false, fields: [f("name", "Material", "text", { required: true, list: true }), f("unit", "Unit", "text", { required: true, default: "pcs", list: true }), f("stockQty", "Stock quantity", "number", { required: true, min: 0, default: 0, list: true, render: "number", help: "Increase when you receive materials; packaging operations consume it." }), f("unitCost", "Unit cost (base currency)", "number", { required: true, min: 0, default: 0, list: true, render: "money" }), f("notes", "Notes", "textarea", { span: 2 })] },
  "price-targets": { key: "price-targets", title: "Target selling prices", singular: "Target price", table: "priceTargets", module: "market", searchKeys: [], canDelete: true, fields: [f("productId", "Product", "select", { required: true, source: "products", list: true }), f("gradeId", "Grade (optional)", "select", { source: "grades" }), f("targetPricePerKg", "Target price per kg", "number", { required: true, min: 0, list: true, render: "number" }), f("currency", "Currency", "select", { required: true, source: "currencies", list: true }), f("active", "Active", "checkbox", { default: true, list: true, render: "bool" }), f("notes", "Notes", "textarea", { span: 2 })], after: async (tx, ctx) => { await generateAlerts(tx, ctx); } },
  "market-prices": {
    key: "market-prices", title: "Market prices", singular: "Market price", table: "marketPrices", module: "market", searchKeys: ["market", "source", "country"], canDelete: true,
    help: "Enter prices you observe or receive from your sources. SmartManager never invents market data.",
    fields: [f("productId", "Product", "select", { required: true, source: "products", list: true }), f("varietyName", "Variety", "text"), f("gradeId", "Quality grade", "select", { source: "grades" }), f("market", "Market", "text", { required: true, list: true }), country,
      f("wholesalePrice", "Wholesale price (per kg)", "number", { min: 0, list: true, render: "number" }), f("retailPrice", "Retail price (per kg)", "number", { min: 0, list: true, render: "number" }), f("currency", "Currency", "select", { required: true, source: "currencies", list: true }), f("priceDate", "Date", "date", { required: true, list: true, render: "date" }), f("source", "Source", "text", { list: true }), f("notes", "Notes", "textarea", { span: 2 })],
    after: async (tx, ctx) => { await generateAlerts(tx, ctx); },
  },
  "exchange-rates": {
    key: "exchange-rates", title: "Exchange rates", singular: "Exchange rate", table: "exchangeRates", module: "finance", searchKeys: ["currency"], canDelete: false, immutable: true,
    help: "Rate = how many units of your base currency equal 1 unit of the foreign currency. Historic transactions keep the rate used at the time.",
    fields: [f("currency", "Currency", "select", { required: true, source: "currencies", list: true }), f("rateToBase", "Rate to base currency", "number", { required: true, min: 0.00000001, step: 0.0001, list: true, render: "number" }), f("effectiveDate", "Effective date", "date", { required: true, list: true, render: "date" })],
    create: async (tx, ctx, v) => { const r = await setExchangeRate(tx, ctx, v as never); return { id: r.id }; },
  },
  expenses: {
    key: "expenses", title: "Operating expenses", singular: "Expense", table: "expenses", module: "finance", searchKeys: ["description", "category"], canDelete: false, immutable: true,
    fields: [f("category", "Category", "select", { required: true, options: [...EXPENSE_CATEGORIES], list: true, render: "badge" }), f("description", "Description", "text", { required: true, list: true }), f("amount", "Amount", "number", { required: true, min: 0.0001, list: true, render: "number" }), f("currency", "Currency", "select", { required: true, source: "currencies", list: true }),
      f("fxRate", "Exchange rate (optional)", "number", { help: "Leave empty to use the configured rate." }), f("expenseDate", "Date", "date", { required: true, list: true, render: "date" }), f("lotId", "Attribute to lot (optional)", "select", { source: "lots" }), f("warehouseId", "Warehouse (optional)", "select", { source: "warehouses" }), f("notes", "Notes", "textarea", { span: 2 })],
    create: async (tx, ctx, v) => { const e = await createExpense(tx, ctx, v as never); return { id: e.id }; },
  },
};

export const CURRENCY_LIST = [...CURRENCIES];

export async function loadOptions(tx: Tx, ctx: Ctx, src: OptionSource): Promise<Opt[]> {
  const T = ctx.tenantId;
  switch (src) {
    case "categories": return (await tx.select().from(S.categories).where(eq(S.categories.tenantId, T)).orderBy(asc(S.categories.name))).map((x) => ({ value: x.id, label: x.name }));
    case "products": return (await tx.select().from(S.products).where(and(eq(S.products.tenantId, T), eq(S.products.active, true))).orderBy(asc(S.products.name))).map((x) => ({ value: x.id, label: x.name }));
    case "grades": return (await tx.select().from(S.grades).where(eq(S.grades.tenantId, T)).orderBy(asc(S.grades.rank))).map((x) => ({ value: x.id, label: x.name }));
    case "gradeCodes": return (await tx.select().from(S.grades).where(eq(S.grades.tenantId, T)).orderBy(asc(S.grades.rank))).map((x) => ({ value: x.code, label: `${x.code} — ${x.name}` }));
    case "formatNames": return (await tx.select().from(S.packagingFormats).where(eq(S.packagingFormats.tenantId, T)).orderBy(asc(S.packagingFormats.netKg))).map((x) => ({ value: x.name, label: x.name }));
    case "warehouses": return (await tx.select().from(S.warehouses).where(eq(S.warehouses.tenantId, T)).orderBy(asc(S.warehouses.name))).map((x) => ({ value: x.id, label: x.name }));
    case "coldRooms": return (await tx.select().from(S.coldRooms).where(eq(S.coldRooms.tenantId, T)).orderBy(asc(S.coldRooms.name))).map((x) => ({ value: x.id, label: x.name }));
    case "zones": { const z = await tx.select().from(S.zones).where(eq(S.zones.tenantId, T)); const r = await tx.select().from(S.coldRooms).where(eq(S.coldRooms.tenantId, T)); const m = new Map(r.map((x) => [x.id, x.name])); return z.map((x) => ({ value: x.id, label: `${m.get(x.coldRoomId)} / Zone ${x.name}` })); }
    case "racks": return (await tx.select().from(S.racks).where(eq(S.racks.tenantId, T))).map((x) => ({ value: x.id, label: x.name }));
    case "packagingMaterials": return (await tx.select().from(S.packagingMaterials).where(eq(S.packagingMaterials.tenantId, T)).orderBy(asc(S.packagingMaterials.name))).map((x) => ({ value: x.id, label: x.name }));
    case "suppliers": return (await tx.select().from(S.suppliers).where(and(eq(S.suppliers.tenantId, T), eq(S.suppliers.active, true))).orderBy(asc(S.suppliers.name))).map((x) => ({ value: x.id, label: x.name }));
    case "customers": return (await tx.select().from(S.customers).where(and(eq(S.customers.tenantId, T), eq(S.customers.active, true))).orderBy(asc(S.customers.name))).map((x) => ({ value: x.id, label: x.name }));
    case "crateTypes": return (await tx.select().from(S.crateTypes).where(eq(S.crateTypes.tenantId, T)).orderBy(asc(S.crateTypes.name))).map((x) => ({ value: x.id, label: `${x.name} (max ${x.maxKg} kg)` }));
    case "currencies": { const t = await getTenant(tx, ctx); return [...new Set([t.baseCurrency, ...CURRENCIES])].map((c) => ({ value: c, label: c })); }
    case "lots": return (await tx.select().from(S.purchaseLots).where(eq(S.purchaseLots.tenantId, T)).orderBy(asc(S.purchaseLots.lotNo))).map((x) => ({ value: x.id, label: x.lotNo }));
  }
}
