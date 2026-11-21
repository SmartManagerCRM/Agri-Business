/** Permission model: <module>.view | <module>.manage plus a few special permissions. */
export const MODULES = [
  "dashboard", "products", "suppliers", "customers", "purchases", "reception", "crates", "warehouses", "inventory",
  "processing", "packaging", "market", "sales", "finance", "reports", "analytics", "assistant", "notifications", "settings", "users",
] as const;
export type Module = (typeof MODULES)[number];

export const SPECIAL_PERMISSIONS = ["inventory.adjust", "sales.dispatch", "finance.payments", "sales.prices", "audit.view"] as const;

export const ALL_PERMISSIONS: string[] = [
  ...MODULES.flatMap((m) => [`${m}.view`, `${m}.manage`]),
  ...SPECIAL_PERMISSIONS,
];

const v = (...m: Module[]) => m.map((x) => `${x}.view`);
const mg = (...m: Module[]) => m.flatMap((x) => [`${x}.view`, `${x}.manage`]);

export const SYSTEM_ROLES: Record<string, { name: string; permissions: string[] }> = {
  owner: { name: "Owner", permissions: ALL_PERMISSIONS },
  general_manager: { name: "General Manager", permissions: ALL_PERMISSIONS.filter((p) => p !== "users.manage") },
  warehouse_manager: {
    name: "Warehouse Manager",
    permissions: [...mg("warehouses", "crates", "inventory", "reception", "processing", "packaging", "notifications"), ...v("dashboard", "products", "purchases", "reports", "market", "sales"), "inventory.adjust", "sales.dispatch"],
  },
  procurement_officer: {
    name: "Procurement Officer",
    permissions: [...mg("suppliers", "purchases", "market", "notifications"), ...v("dashboard", "products", "inventory", "reception", "warehouses", "reports", "analytics")],
  },
  warehouse_operator: {
    name: "Warehouse Operator",
    permissions: [...mg("crates", "reception", "processing", "packaging"), ...v("products", "inventory", "warehouses", "notifications", "dashboard")],
  },
  sales_manager: {
    name: "Sales Manager",
    permissions: [...mg("customers", "sales", "market", "notifications"), ...v("dashboard", "products", "inventory", "reports", "analytics"), "sales.prices", "sales.dispatch"],
  },
  accountant: {
    name: "Accountant",
    permissions: [...mg("finance", "reports", "notifications"), ...v("dashboard", "purchases", "sales", "suppliers", "customers", "inventory", "analytics"), "finance.payments", "audit.view"],
  },
};

/** Which subscription feature each module needs (modules not listed are in every plan) */
export const MODULE_FEATURE: Partial<Record<Module, string>> = {
  crates: "crates",
  packaging: "packaging",
  processing: "packaging",
  analytics: "finance_analytics",
  assistant: "ai_assistant",
};

export const ALL_FEATURES = ["crates", "cold_storage", "multi_warehouse", "packaging", "finance_analytics", "multi_branch", "advanced_analytics", "ai_assistant", "api", "automation"] as const;

export const FEATURE_LABELS: Record<string, string> = {
  crates: "Plastic crate tracking", cold_storage: "Cold storage management (temperature, map)", multi_warehouse: "Multiple warehouses",
  packaging: "Sorting, processing & packaging", finance_analytics: "Financial analytics & recommendations", multi_branch: "Multiple branches",
  advanced_analytics: "Advanced analytics", ai_assistant: "AI business assistant", api: "API integrations", automation: "Advanced automation",
};

/** Seed defaults only — all prices/limits are editable by the platform owner in Super Admin. */
export const DEFAULT_PLANS = [
  { code: "starter", name: "Starter", description: "Basic purchasing, basic inventory and sales for a single warehouse.", priceMonthly: 29, priceYearly: 290, currency: "USD", trialDays: 14, sortOrder: 1,
    limits: { maxUsers: 3, maxWarehouses: 1, maxProducts: 50, maxBranches: 1 } as Record<string, number | null>, features: [] as string[] },
  { code: "professional", name: "Professional", description: "Multiple warehouses, crate tracking, cold storage, packaging and financial analytics.", priceMonthly: 79, priceYearly: 790, currency: "USD", trialDays: 14, sortOrder: 2,
    limits: { maxUsers: 15, maxWarehouses: 10, maxProducts: 500, maxBranches: 1 } as Record<string, number | null>, features: ["crates", "cold_storage", "multi_warehouse", "packaging", "finance_analytics"] },
  { code: "enterprise", name: "Enterprise", description: "Multiple branches, advanced analytics, unlimited users, AI assistant, API and automation.", priceMonthly: 199, priceYearly: 1990, currency: "USD", trialDays: 14, sortOrder: 3,
    limits: { maxUsers: null, maxWarehouses: null, maxProducts: null, maxBranches: null } as Record<string, number | null>, features: ["crates", "cold_storage", "multi_warehouse", "packaging", "finance_analytics", "multi_branch", "advanced_analytics", "ai_assistant", "api", "automation"] },
];

export function effectivePermissions(role: string[], extra: string[] = [], denied: string[] = []): Set<string> {
  const s = new Set<string>([...role, ...extra]);
  for (const d of denied) s.delete(d);
  for (const p of [...s]) if (p.endsWith(".manage")) s.add(p.replace(/\.manage$/, ".view"));
  return s;
}
