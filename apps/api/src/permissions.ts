export type Role = 'owner' | 'general_manager' | 'warehouse_manager' | 'warehouse_operator' | 'procurement_officer' | 'sales_manager' | 'accountant';
export const ROLE_PERMS: Record<Role, string[]> = {
  owner: ['*'],
  general_manager: ['*', '!users.manage', '!devices.manage'],
  warehouse_manager: ['products.read', 'stock.read', 'stock.write', 'purchase.read', 'crates.write', 'warehouse.write'],
  warehouse_operator: ['products.read', 'stock.read', 'stock.write'],
  procurement_officer: ['products.read', 'products.write', 'purchase.read', 'purchase.write', 'stock.read'],
  sales_manager: ['products.read', 'stock.read', 'sales.read', 'sales.write', 'stock.dispatch'],
  accountant: ['products.read', 'purchase.read', 'sales.read', 'finance.read', 'finance.write', 'stock.read'],
};
/** Custom per-user grants are added to the role's set; "!x" entries remove x from a wildcard role. */
export function can(role: Role, extra: string[], perm: string): boolean {
  const base = ROLE_PERMS[role] ?? [];
  if (base.includes(`!${perm}`)) return extra.includes(perm);
  return base.includes('*') || base.includes(perm) || extra.includes(perm);
}
