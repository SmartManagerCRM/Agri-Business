import {
  pgTable, uuid, text, integer, boolean, timestamp, date, jsonb, numeric, index, uniqueIndex, bigserial,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/* ---------- helpers ---------- */
const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "cascade" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
/** weight in kg (3 decimals) */
const kg = (name: string) => numeric(name, { precision: 18, scale: 3, mode: "number" });
/** money (4 decimals) */
const money = (name: string) => numeric(name, { precision: 18, scale: 4, mode: "number" });
const rate = (name: string) => numeric(name, { precision: 18, scale: 8, mode: "number" });

/* =====================================================================
 * PLATFORM / SAAS
 * ===================================================================== */
export const plans = pgTable("plans", {
  id: id(),
  code: text("code").notNull().unique(), // starter | professional | enterprise | custom
  name: text("name").notNull(),
  description: text("description"),
  priceMonthly: money("price_monthly").notNull().default(0),
  priceYearly: money("price_yearly").notNull().default(0),
  currency: text("currency").notNull().default("TND"),
  trialDays: integer("trial_days").notNull().default(14),
  /** { maxUsers, maxWarehouses, maxProducts, maxBranches } ; null = unlimited */
  limits: jsonb("limits").$type<Record<string, number | null>>().notNull().default({}),
  /** feature flags e.g. crates, cold_storage, packaging, finance_analytics, ai_assistant, api, multi_branch */
  features: jsonb("features").$type<string[]>().notNull().default([]),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
});

export const tenants = pgTable("tenants", {
  id: id(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  status: text("status").$type<"trial" | "active" | "suspended" | "cancelled">().notNull().default("trial"),
  planId: uuid("plan_id").references(() => plans.id),
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  defaultLanguage: text("default_language").notNull().default("en"),
  baseCurrency: text("base_currency").notNull().default("TND"),
  allocationStrategy: text("allocation_strategy").$type<"FIFO" | "FEFO">().notNull().default("FIFO"),
  /** default storage cost per kg per day when a cold room has none configured */
  defaultStorageCostKgDay: money("default_storage_cost_kg_day").notNull().default(0),
  lotSeq: integer("lot_seq").notNull().default(0), // legacy placeholder (sequences table is used)
  branding: jsonb("branding").$type<{ companyName?: string; address?: string; phone?: string; email?: string; taxId?: string; logoUrl?: string; primaryColor?: string; footer?: string }>().notNull().default({}),
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const subscriptions = pgTable("subscriptions", {
  id: id(),
  tenantId: tenantId(),
  planId: uuid("plan_id").notNull().references(() => plans.id),
  status: text("status").$type<"trial" | "active" | "past_due" | "cancelled" | "expired">().notNull().default("trial"),
  billingCycle: text("billing_cycle").$type<"monthly" | "yearly">().notNull().default("monthly"),
  currentPeriodStart: timestamp("current_period_start", { withTimezone: true }).notNull().defaultNow(),
  currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("subscriptions_tenant_idx").on(t.tenantId)]);

export const subscriptionPayments = pgTable("subscription_payments", {
  id: id(),
  tenantId: tenantId(),
  subscriptionId: uuid("subscription_id").references(() => subscriptions.id),
  amount: money("amount").notNull(),
  currency: text("currency").notNull(),
  method: text("method").notNull().default("bank_transfer"),
  reference: text("reference"),
  paidAt: timestamp("paid_at", { withTimezone: true }).notNull().defaultNow(),
  notes: text("notes"),
  recordedBy: uuid("recorded_by"),
}, (t) => [index("subpay_tenant_idx").on(t.tenantId)]);

export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: updatedAt(),
});

export const supportTickets = pgTable("support_tickets", {
  id: id(),
  tenantId: tenantId(),
  userId: uuid("user_id"),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<"open" | "in_progress" | "resolved" | "closed">().notNull().default("open"),
  priority: text("priority").notNull().default("normal"),
  response: text("response"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("tickets_tenant_idx").on(t.tenantId)]);

/* =====================================================================
 * USERS / ROLES
 * ===================================================================== */
export const roles = pgTable("roles", {
  id: id(),
  tenantId: tenantId(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  isSystem: boolean("is_system").notNull().default(false),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
}, (t) => [uniqueIndex("roles_tenant_key").on(t.tenantId, t.key)]);

export const users = pgTable("users", {
  id: id(),
  /** null for platform super admins */
  tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  roleKey: text("role_key").notNull().default("owner"),
  isSuperAdmin: boolean("is_super_admin").notNull().default(false),
  /** extra permissions granted on top of the role */
  extraPermissions: jsonb("extra_permissions").$type<string[]>().notNull().default([]),
  deniedPermissions: jsonb("denied_permissions").$type<string[]>().notNull().default([]),
  language: text("language"),
  active: boolean("active").notNull().default(true),
  failedLogins: integer("failed_logins").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("users_email_unique").on(sql`lower(${t.email})`), index("users_tenant_idx").on(t.tenantId)]);

export const auditLogs = pgTable("audit_logs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  tenantId: uuid("tenant_id"),
  userId: uuid("user_id"),
  userName: text("user_name"),
  action: text("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ip: text("ip"),
  createdAt: createdAt(),
}, (t) => [index("audit_tenant_idx").on(t.tenantId, t.createdAt), index("audit_entity_idx").on(t.entity, t.entityId)]);

/** Per-tenant, per-year document sequences (LOT-2026-000001, PO-..., SO-...) */
export const sequences = pgTable("sequences", {
  tenantId: tenantId(),
  key: text("key").notNull(), // e.g. LOT-2026
  value: integer("value").notNull().default(0),
}, (t) => [uniqueIndex("sequences_pk").on(t.tenantId, t.key)]);

/* =====================================================================
 * MASTER DATA
 * ===================================================================== */
export const categories = pgTable("categories", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  description: text("description"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("categories_uq").on(t.tenantId, t.name)]);

export const products = pgTable("products", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  sku: text("sku").notNull(),
  categoryId: uuid("category_id").references(() => categories.id),
  defaultVariety: text("default_variety"),
  origin: text("origin"),
  imageUrl: text("image_url"),
  unit: text("unit").notNull().default("kg"),
  purchaseUnit: text("purchase_unit").notNull().default("kg"),
  sellingUnit: text("selling_unit").notNull().default("kg"),
  storageType: text("storage_type").$type<"refrigerated" | "frozen" | "controlled_atmosphere" | "ambient">().notNull().default("refrigerated"),
  tempMin: numeric("temp_min", { precision: 6, scale: 2, mode: "number" }),
  tempMax: numeric("temp_max", { precision: 6, scale: 2, mode: "number" }),
  humidityMin: numeric("humidity_min", { precision: 6, scale: 2, mode: "number" }),
  humidityMax: numeric("humidity_max", { precision: 6, scale: 2, mode: "number" }),
  maxStorageDays: integer("max_storage_days"),
  /** % of stock expected to deteriorate per month of storage (used in storage economics) */
  monthlyDeteriorationPct: numeric("monthly_deterioration_pct", { precision: 6, scale: 2, mode: "number" }).default(0),
  qualityGrades: jsonb("quality_grades").$type<string[]>().notNull().default([]),
  packagingFormats: jsonb("packaging_formats").$type<string[]>().notNull().default([]),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(), updatedAt: updatedAt(),
}, (t) => [uniqueIndex("products_sku_uq").on(t.tenantId, t.sku), index("products_tenant_idx").on(t.tenantId)]);

export const varieties = pgTable("varieties", {
  id: id(), tenantId: tenantId(),
  productId: uuid("product_id").notNull().references(() => products.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  notes: text("notes"),
}, (t) => [uniqueIndex("varieties_uq").on(t.tenantId, t.productId, t.name)]);

export const grades = pgTable("grades", {
  id: id(), tenantId: tenantId(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  rank: integer("rank").notNull().default(0), // lower = better
  isRejected: boolean("is_rejected").notNull().default(false),
}, (t) => [uniqueIndex("grades_uq").on(t.tenantId, t.code)]);

export const packagingFormats = pgTable("packaging_formats", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  netKg: kg("net_kg").notNull(),
  packagingType: text("packaging_type").notNull().default("carton"),
  active: boolean("active").notNull().default(true),
}, (t) => [uniqueIndex("packfmt_uq").on(t.tenantId, t.name)]);

export const suppliers = pgTable("suppliers", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  companyName: text("company_name"),
  contactPerson: text("contact_person"),
  phone: text("phone"), email: text("email"), address: text("address"), country: text("country"),
  taxId: text("tax_id"),
  bankInfo: text("bank_info"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(0),
  productsSupplied: text("products_supplied"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("suppliers_tenant_idx").on(t.tenantId)]);

export const customers = pgTable("customers", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  companyName: text("company_name"),
  phone: text("phone"), email: text("email"), address: text("address"), country: text("country"),
  taxId: text("tax_id"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(0),
  customerType: text("customer_type").notNull().default("local"),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [index("customers_tenant_idx").on(t.tenantId)]);

export const documents = pgTable("documents", {
  id: id(), tenantId: tenantId(),
  entityType: text("entity_type").notNull(), // supplier | purchase | reception | lot | customer | ...
  entityId: text("entity_id").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  storageKey: text("storage_key").notNull(),
  kind: text("kind").notNull().default("document"), // contract | invoice | photo | document
  uploadedBy: uuid("uploaded_by"),
  createdAt: createdAt(),
}, (t) => [index("documents_entity_idx").on(t.tenantId, t.entityType, t.entityId)]);

export const exchangeRates = pgTable("exchange_rates", {
  id: id(), tenantId: tenantId(),
  currency: text("currency").notNull(),
  /** units of base currency per 1 unit of `currency` */
  rateToBase: rate("rate_to_base").notNull(),
  effectiveDate: date("effective_date").notNull().default(sql`current_date`),
  createdAt: createdAt(),
}, (t) => [index("fx_idx").on(t.tenantId, t.currency, t.effectiveDate)]);

/* =====================================================================
 * WAREHOUSES / COLD ROOMS
 * ===================================================================== */
export const warehouses = pgTable("warehouses", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(), code: text("code").notNull(),
  branch: text("branch"), address: text("address"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("warehouses_uq").on(t.tenantId, t.code)]);

export const coldRooms = pgTable("cold_rooms", {
  id: id(), tenantId: tenantId(),
  warehouseId: uuid("warehouse_id").notNull().references(() => warehouses.id),
  name: text("name").notNull(),
  storageType: text("storage_type").notNull().default("refrigerated"),
  capacityKg: kg("capacity_kg").notNull().default(0),
  tempMin: numeric("temp_min", { precision: 6, scale: 2, mode: "number" }),
  tempMax: numeric("temp_max", { precision: 6, scale: 2, mode: "number" }),
  humidityMin: numeric("humidity_min", { precision: 6, scale: 2, mode: "number" }),
  humidityMax: numeric("humidity_max", { precision: 6, scale: 2, mode: "number" }),
  currentTemp: numeric("current_temp", { precision: 6, scale: 2, mode: "number" }),
  currentHumidity: numeric("current_humidity", { precision: 6, scale: 2, mode: "number" }),
  status: text("status").$type<"operational" | "maintenance" | "offline">().notNull().default("operational"),
  storageCostKgDay: money("storage_cost_kg_day"),
  sensorId: text("sensor_id"), // future IoT binding
  createdAt: createdAt(),
}, (t) => [index("coldrooms_tenant_idx").on(t.tenantId, t.warehouseId)]);

export const zones = pgTable("zones", {
  id: id(), tenantId: tenantId(),
  coldRoomId: uuid("cold_room_id").notNull().references(() => coldRooms.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
}, (t) => [uniqueIndex("zones_uq").on(t.coldRoomId, t.name)]);

export const racks = pgTable("racks", {
  id: id(), tenantId: tenantId(),
  zoneId: uuid("zone_id").notNull().references(() => zones.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  shelves: integer("shelves").notNull().default(1),
}, (t) => [uniqueIndex("racks_uq").on(t.zoneId, t.name)]);

export const storageLocations = pgTable("storage_locations", {
  id: id(), tenantId: tenantId(),
  coldRoomId: uuid("cold_room_id").notNull().references(() => coldRooms.id, { onDelete: "cascade" }),
  zoneId: uuid("zone_id").references(() => zones.id, { onDelete: "set null" }),
  rackId: uuid("rack_id").references(() => racks.id, { onDelete: "set null" }),
  shelf: text("shelf"),
  position: text("position"),
  label: text("label").notNull(), // "Cold Room 01 / Zone A / Rack 03"
  capacityKg: kg("capacity_kg"),
}, (t) => [uniqueIndex("locations_uq").on(t.tenantId, t.coldRoomId, t.label)]);

export const temperatureRecords = pgTable("temperature_records", {
  id: id(), tenantId: tenantId(),
  coldRoomId: uuid("cold_room_id").notNull().references(() => coldRooms.id, { onDelete: "cascade" }),
  temperature: numeric("temperature", { precision: 6, scale: 2, mode: "number" }).notNull(),
  humidity: numeric("humidity", { precision: 6, scale: 2, mode: "number" }),
  source: text("source").notNull().default("manual"), // manual | sensor
  recordedBy: uuid("recorded_by"),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("temp_idx").on(t.coldRoomId, t.recordedAt)]);

/* =====================================================================
 * PURCHASING
 * ===================================================================== */
export const purchases = pgTable("purchases", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  varietyId: uuid("variety_id").references(() => varieties.id),
  varietyName: text("variety_name"),
  origin: text("origin"),
  purchaseDate: date("purchase_date").notNull(),
  quantityKg: kg("quantity_kg").notNull(),
  pricePerKg: money("price_per_kg").notNull(), // in purchase currency
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1), // to tenant base at purchase time
  productAmount: money("product_amount").notNull(), // qty * price (original currency)
  transportCost: money("transport_cost").notNull().default(0),
  loadingCost: money("loading_cost").notNull().default(0),
  unloadingCost: money("unloading_cost").notNull().default(0),
  commission: money("commission").notNull().default(0),
  otherCosts: money("other_costs").notNull().default(0),
  totalAmount: money("total_amount").notNull(), // original currency incl. expenses
  totalAmountBase: money("total_amount_base").notNull(),
  paidBase: money("paid_base").notNull().default(0),
  paymentStatus: text("payment_status").$type<"unpaid" | "partial" | "paid">().notNull().default("unpaid"),
  dueDate: date("due_date"),
  status: text("status").$type<"ordered" | "received" | "cancelled">().notNull().default("ordered"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("purchases_ref_uq").on(t.tenantId, t.reference), index("purchases_tenant_idx").on(t.tenantId, t.purchaseDate), index("purchases_supplier_idx").on(t.supplierId)]);

export const purchaseLots = pgTable("purchase_lots", {
  id: id(), tenantId: tenantId(),
  lotNo: text("lot_no").notNull(),
  purchaseId: uuid("purchase_id").notNull().references(() => purchases.id),
  supplierId: uuid("supplier_id").notNull().references(() => suppliers.id),
  productId: uuid("product_id").notNull().references(() => products.id),
  varietyName: text("variety_name"),
  origin: text("origin"),
  grossKg: kg("gross_kg").notNull(),
  receivedKg: kg("received_kg").notNull().default(0),
  acceptedKg: kg("accepted_kg").notNull().default(0),
  rejectedKg: kg("rejected_kg").notNull().default(0),
  damagedKg: kg("damaged_kg").notNull().default(0),
  /** cost in tenant base currency */
  productCostBase: money("product_cost_base").notNull().default(0),
  expensesCostBase: money("expenses_cost_base").notNull().default(0),
  totalCostBase: money("total_cost_base").notNull().default(0),
  costPerKgBase: money("cost_per_kg_base").notNull().default(0), // total cost / accepted kg
  status: text("status").$type<"pending_reception" | "received" | "closed" | "cancelled">().notNull().default("pending_reception"),
  receivedAt: timestamp("received_at", { withTimezone: true }),
  storageDeadline: date("storage_deadline"),
  needsInspection: boolean("needs_inspection").notNull().default(false),
  lastInspectionAt: timestamp("last_inspection_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("lots_no_uq").on(t.tenantId, t.lotNo), index("lots_tenant_idx").on(t.tenantId, t.productId), index("lots_purchase_idx").on(t.purchaseId)]);

export const receptions = pgTable("receptions", {
  id: id(), tenantId: tenantId(),
  lotId: uuid("lot_id").notNull().references(() => purchaseLots.id),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  receivedKg: kg("received_kg").notNull(),
  crateCount: integer("crate_count").notNull().default(0),
  avgKgPerCrate: kg("avg_kg_per_crate"),
  acceptedKg: kg("accepted_kg").notNull(),
  rejectedKg: kg("rejected_kg").notNull().default(0),
  damagedKg: kg("damaged_kg").notNull().default(0),
  gradeId: uuid("grade_id").references(() => grades.id),
  condition: text("condition"),
  notes: text("notes"),
  receivedBy: uuid("received_by"),
}, (t) => [index("receptions_lot_idx").on(t.lotId)]);

export const qualityInspections = pgTable("quality_inspections", {
  id: id(), tenantId: tenantId(),
  lotId: uuid("lot_id").notNull().references(() => purchaseLots.id),
  receptionId: uuid("reception_id").references(() => receptions.id),
  gradeId: uuid("grade_id").references(() => grades.id),
  result: text("result").notNull().default("passed"), // passed | warning | failed
  condition: text("condition"),
  notes: text("notes"),
  inspectedBy: uuid("inspected_by"),
  inspectedAt: timestamp("inspected_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("inspections_lot_idx").on(t.lotId)]);

/* =====================================================================
 * CRATES (reusable assets — never mixed with stock accounting)
 * ===================================================================== */
export const crateTypes = pgTable("crate_types", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  maxKg: kg("max_kg").notNull(),
  tareKg: kg("tare_kg").notNull().default(0),
  unitValue: money("unit_value").notNull().default(0), // asset value per crate
  notes: text("notes"),
}, (t) => [uniqueIndex("cratetypes_uq").on(t.tenantId, t.name)]);

export const crates = pgTable("crates", {
  id: id(), tenantId: tenantId(),
  code: text("code").notNull(), // CRATE-000145
  typeId: uuid("type_id").notNull().references(() => crateTypes.id),
  qrToken: text("qr_token").notNull(),
  status: text("status").$type<"empty" | "occupied" | "reserved" | "cleaning" | "damaged" | "maintenance" | "lost">().notNull().default("empty"),
  productId: uuid("product_id").references(() => products.id),
  lotId: uuid("lot_id").references(() => purchaseLots.id),
  gradeId: uuid("grade_id").references(() => grades.id),
  netKg: kg("net_kg").notNull().default(0),
  coldRoomId: uuid("cold_room_id").references(() => coldRooms.id),
  locationId: uuid("location_id").references(() => storageLocations.id),
  loadedAt: timestamp("loaded_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  notes: text("notes"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("crates_code_uq").on(t.tenantId, t.code), uniqueIndex("crates_qr_uq").on(t.qrToken), index("crates_status_idx").on(t.tenantId, t.status), index("crates_lot_idx").on(t.lotId)]);

export const crateMovements = pgTable("crate_movements", {
  id: id(), tenantId: tenantId(),
  crateId: uuid("crate_id").notNull().references(() => crates.id),
  type: text("type").notNull(), // created | load | unload | transfer | status | clean | lost | found
  fromStatus: text("from_status"), toStatus: text("to_status"),
  fromLocationId: uuid("from_location_id"), toLocationId: uuid("to_location_id"),
  fromColdRoomId: uuid("from_cold_room_id"), toColdRoomId: uuid("to_cold_room_id"),
  lotId: uuid("lot_id"), productId: uuid("product_id"),
  kg: kg("kg"),
  note: text("note"),
  userId: uuid("user_id"),
  createdAt: createdAt(),
}, (t) => [index("cratemov_idx").on(t.crateId, t.createdAt)]);

/* =====================================================================
 * INVENTORY (immutable ledger + transactionally-maintained balances)
 * ===================================================================== */
export const inventoryTransactions = pgTable("inventory_transactions", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  tenantId: tenantId(),
  /** groups all lines of one business operation */
  txGroup: uuid("tx_group").notNull(),
  type: text("type").notNull(), // reception | storage_in | transfer | withdrawal | processing_in | processing_out | packaging_in | packaging_out | sale_dispatch | loss | damage | adjustment
  stockKind: text("stock_kind").$type<"raw" | "finished">().notNull().default("raw"),
  productId: uuid("product_id").notNull(),
  gradeId: uuid("grade_id"),
  lotId: uuid("lot_id").notNull(),
  coldRoomId: uuid("cold_room_id"), // null = receiving / unassigned area
  locationId: uuid("location_id"),
  crateId: uuid("crate_id"),
  packagingFormatId: uuid("packaging_format_id"),
  qtyKg: kg("qty_kg").notNull().default(0), // signed
  units: numeric("units", { precision: 18, scale: 3, mode: "number" }).notNull().default(0), // signed (finished goods)
  valueBase: money("value_base").notNull().default(0), // signed
  refType: text("ref_type"), refId: text("ref_id"),
  reason: text("reason"),
  userId: uuid("user_id"),
  createdAt: createdAt(),
}, (t) => [index("invtx_tenant_idx").on(t.tenantId, t.createdAt), index("invtx_lot_idx").on(t.tenantId, t.lotId), index("invtx_group_idx").on(t.txGroup), index("invtx_ref_idx").on(t.refType, t.refId)]);

export const inventoryBalances = pgTable("inventory_balances", {
  id: id(), tenantId: tenantId(),
  /** deterministic composite key: kind|lot|grade|coldRoom|crate|format */
  balanceKey: text("balance_key").notNull(),
  stockKind: text("stock_kind").$type<"raw" | "finished">().notNull().default("raw"),
  productId: uuid("product_id").notNull(),
  gradeId: uuid("grade_id"),
  lotId: uuid("lot_id").notNull(),
  coldRoomId: uuid("cold_room_id"),
  locationId: uuid("location_id"),
  crateId: uuid("crate_id"),
  packagingFormatId: uuid("packaging_format_id"),
  qtyKg: kg("qty_kg").notNull().default(0),
  units: numeric("units", { precision: 18, scale: 3, mode: "number" }).notNull().default(0),
  valueBase: money("value_base").notNull().default(0),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("balances_key_uq").on(t.tenantId, t.balanceKey), index("balances_lot_idx").on(t.tenantId, t.lotId), index("balances_product_idx").on(t.tenantId, t.productId)]);

/* =====================================================================
 * PROCESSING & PACKAGING
 * ===================================================================== */
export const processingOperations = pgTable("processing_operations", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  productId: uuid("product_id").notNull().references(() => products.id),
  processedAt: date("processed_at").notNull(),
  employees: text("employees"),
  expenseAmount: money("expense_amount").notNull().default(0),
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1),
  expenseBase: money("expense_base").notNull().default(0),
  inputKg: kg("input_kg").notNull(),
  outputKg: kg("output_kg").notNull(),
  lossKg: kg("loss_kg").notNull().default(0),
  damagedKg: kg("damaged_kg").notNull().default(0),
  targetColdRoomId: uuid("target_cold_room_id"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("proc_ref_uq").on(t.tenantId, t.reference)]);

export const processingLines = pgTable("processing_lines", {
  id: id(), tenantId: tenantId(),
  operationId: uuid("operation_id").notNull().references(() => processingOperations.id, { onDelete: "cascade" }),
  direction: text("direction").notNull(), // input | output | loss | damaged
  lotId: uuid("lot_id").notNull(),
  gradeId: uuid("grade_id"),
  kg: kg("kg").notNull(),
  unitCostBase: money("unit_cost_base").notNull().default(0),
  valueBase: money("value_base").notNull().default(0),
}, (t) => [index("proclines_op_idx").on(t.operationId)]);

export const packagingMaterials = pgTable("packaging_materials", {
  id: id(), tenantId: tenantId(),
  name: text("name").notNull(),
  unit: text("unit").notNull().default("pcs"),
  stockQty: numeric("stock_qty", { precision: 18, scale: 3, mode: "number" }).notNull().default(0),
  unitCost: money("unit_cost").notNull().default(0),
  notes: text("notes"),
}, (t) => [uniqueIndex("pkgmat_uq").on(t.tenantId, t.name)]);

export const packagingOperations = pgTable("packaging_operations", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  productId: uuid("product_id").notNull().references(() => products.id),
  gradeId: uuid("grade_id").references(() => grades.id),
  formatId: uuid("format_id").notNull().references(() => packagingFormats.id),
  materialId: uuid("material_id").references(() => packagingMaterials.id),
  packagingType: text("packaging_type"),
  packagedAt: date("packaged_at").notNull(),
  units: integer("units").notNull(),
  netKgPerUnit: kg("net_kg_per_unit").notNull(),
  inputKg: kg("input_kg").notNull(),
  inputValueBase: money("input_value_base").notNull().default(0),
  materialCostBase: money("material_cost_base").notNull().default(0),
  laborCostBase: money("labor_cost_base").notNull().default(0),
  processingCostBase: money("processing_cost_base").notNull().default(0),
  totalCostBase: money("total_cost_base").notNull().default(0),
  costPerKgBase: money("cost_per_kg_base").notNull().default(0),
  costPerUnitBase: money("cost_per_unit_base").notNull().default(0),
  targetColdRoomId: uuid("target_cold_room_id"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("pack_ref_uq").on(t.tenantId, t.reference)]);

/* =====================================================================
 * MARKET PRICES
 * ===================================================================== */
export const marketPrices = pgTable("market_prices", {
  id: id(), tenantId: tenantId(),
  productId: uuid("product_id").notNull().references(() => products.id),
  varietyName: text("variety_name"),
  gradeId: uuid("grade_id").references(() => grades.id),
  market: text("market").notNull(),
  country: text("country"),
  wholesalePrice: money("wholesale_price"),
  retailPrice: money("retail_price"),
  currency: text("currency").notNull(),
  priceDate: date("price_date").notNull(),
  source: text("source"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [index("mp_idx").on(t.tenantId, t.productId, t.priceDate)]);

export const priceTargets = pgTable("price_targets", {
  id: id(), tenantId: tenantId(),
  productId: uuid("product_id").notNull().references(() => products.id),
  gradeId: uuid("grade_id").references(() => grades.id),
  targetPricePerKg: money("target_price_per_kg").notNull(),
  currency: text("currency").notNull(),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
}, (t) => [index("pt_idx").on(t.tenantId, t.productId)]);

/* =====================================================================
 * SALES
 * ===================================================================== */
export const salesOrders = pgTable("sales_orders", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  saleType: text("sale_type").$type<"local" | "wholesale" | "export">().notNull().default("local"),
  status: text("status").$type<"quotation" | "confirmed" | "partially_delivered" | "delivered" | "cancelled">().notNull().default("quotation"),
  orderDate: date("order_date").notNull(),
  validUntil: date("valid_until"),
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1),
  discount: money("discount").notNull().default(0),
  transport: money("transport").notNull().default(0),
  otherCharges: money("other_charges").notNull().default(0),
  paymentMethod: text("payment_method"),
  paymentTermsDays: integer("payment_terms_days").notNull().default(0),
  subtotal: money("subtotal").notNull().default(0),
  total: money("total").notNull().default(0), // original currency
  totalBase: money("total_base").notNull().default(0),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("so_ref_uq").on(t.tenantId, t.reference), index("so_customer_idx").on(t.customerId)]);

export const salesOrderLines = pgTable("sales_order_lines", {
  id: id(), tenantId: tenantId(),
  orderId: uuid("order_id").notNull().references(() => salesOrders.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull().references(() => products.id),
  gradeId: uuid("grade_id").references(() => grades.id),
  packagingFormatId: uuid("packaging_format_id").references(() => packagingFormats.id),
  /** if packaging format set: quantity is in units, price per unit; else quantity in kg, price per kg */
  quantity: numeric("quantity", { precision: 18, scale: 3, mode: "number" }).notNull(),
  unitPrice: money("unit_price").notNull(),
  deliveredQty: numeric("delivered_qty", { precision: 18, scale: 3, mode: "number" }).notNull().default(0),
  lineTotal: money("line_total").notNull(),
}, (t) => [index("sol_order_idx").on(t.orderId)]);

export const deliveries = pgTable("deliveries", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  orderId: uuid("order_id").notNull().references(() => salesOrders.id),
  deliveryDate: date("delivery_date").notNull(),
  status: text("status").$type<"confirmed" | "cancelled">().notNull().default("confirmed"),
  transporter: text("transporter"),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("del_ref_uq").on(t.tenantId, t.reference)]);

export const deliveryLines = pgTable("delivery_lines", {
  id: id(), tenantId: tenantId(),
  deliveryId: uuid("delivery_id").notNull().references(() => deliveries.id, { onDelete: "cascade" }),
  orderLineId: uuid("order_line_id").notNull().references(() => salesOrderLines.id),
  lotId: uuid("lot_id").notNull(),
  productId: uuid("product_id").notNull(),
  gradeId: uuid("grade_id"),
  packagingFormatId: uuid("packaging_format_id"),
  kg: kg("kg").notNull(),
  units: numeric("units", { precision: 18, scale: 3, mode: "number" }).notNull().default(0),
  cogsBase: money("cogs_base").notNull().default(0),
}, (t) => [index("dl_delivery_idx").on(t.deliveryId), index("dl_lot_idx").on(t.lotId)]);

export const invoices = pgTable("invoices", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  orderId: uuid("order_id").notNull().references(() => salesOrders.id),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  issueDate: date("issue_date").notNull(),
  dueDate: date("due_date"),
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1),
  total: money("total").notNull(),
  totalBase: money("total_base").notNull(),
  paidBase: money("paid_base").notNull().default(0),
  status: text("status").$type<"unpaid" | "partial" | "paid" | "void">().notNull().default("unpaid"),
  notes: text("notes"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("inv_ref_uq").on(t.tenantId, t.reference), index("inv_customer_idx").on(t.customerId)]);

/* =====================================================================
 * FINANCE
 * ===================================================================== */
export const payments = pgTable("payments", {
  id: id(), tenantId: tenantId(),
  reference: text("reference").notNull(),
  direction: text("direction").$type<"in" | "out">().notNull(),
  partyType: text("party_type").notNull(), // supplier | customer
  partyId: uuid("party_id").notNull(),
  targetType: text("target_type").notNull(), // purchase | invoice
  targetId: uuid("target_id").notNull(),
  amount: money("amount").notNull(), // payment currency
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1),
  amountBase: money("amount_base").notNull(),
  method: text("method").notNull().default("cash"),
  paidAt: date("paid_at").notNull(),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("pay_ref_uq").on(t.tenantId, t.reference), index("pay_target_idx").on(t.targetType, t.targetId), index("pay_party_idx").on(t.partyId)]);

export const expenses = pgTable("expenses", {
  id: id(), tenantId: tenantId(),
  category: text("category").notNull(), // transportation | storage | electricity | labor | packaging_materials | maintenance | other
  description: text("description").notNull(),
  amount: money("amount").notNull(),
  currency: text("currency").notNull(),
  fxRate: rate("fx_rate").notNull().default(1),
  amountBase: money("amount_base").notNull(),
  expenseDate: date("expense_date").notNull(),
  lotId: uuid("lot_id").references(() => purchaseLots.id),
  warehouseId: uuid("warehouse_id").references(() => warehouses.id),
  paid: boolean("paid").notNull().default(true),
  notes: text("notes"),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
}, (t) => [index("expenses_idx").on(t.tenantId, t.expenseDate)]);

/* =====================================================================
 * NOTIFICATIONS
 * ===================================================================== */
export const notifications = pgTable("notifications", {
  id: id(), tenantId: tenantId(),
  type: text("type").notNull(),
  severity: text("severity").$type<"info" | "warning" | "critical">().notNull().default("info"),
  title: text("title").notNull(),
  body: text("body"),
  entityType: text("entity_type"), entityId: text("entity_id"),
  link: text("link"),
  dedupeKey: text("dedupe_key").notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("notif_dedupe_uq").on(t.tenantId, t.dedupeKey), index("notif_tenant_idx").on(t.tenantId, t.createdAt)]);

/** tables that carry tenant_id and must have row-level security */
export const TENANT_TABLES = [
  "subscriptions", "subscription_payments", "support_tickets", "roles", "sequences", "categories", "products", "varieties", "grades",
  "packaging_formats", "suppliers", "customers", "documents", "exchange_rates", "warehouses", "cold_rooms", "zones", "racks",
  "storage_locations", "temperature_records", "purchases", "purchase_lots", "receptions", "quality_inspections", "crate_types",
  "crates", "crate_movements", "inventory_transactions", "inventory_balances", "processing_operations", "processing_lines",
  "packaging_materials", "packaging_operations", "market_prices", "price_targets", "sales_orders", "sales_order_lines",
  "deliveries", "delivery_lines", "invoices", "payments", "expenses", "notifications",
] as const;
