export type Role = 'owner' | 'general_manager' | 'warehouse_manager' | 'warehouse_operator' | 'procurement_officer' | 'sales_manager' | 'accountant';
/** Permission strings are `<module>.<read|write|…>`; `<module>.*` grants the whole module, `*` everything, `!x` carves x out of a wildcard. */
export const MODULES = ['products', 'suppliers', 'customers', 'purchase', 'reception', 'stock', 'crates', 'warehouse', 'processing', 'packaging', 'market', 'sales', 'finance', 'reports', 'notifications', 'assistant', 'settings', 'users', 'devices'] as const;
export const ROLE_PERMS: Record<Role, string[]> = {
  owner: ['*'],
  general_manager: ['*', '!users.manage', '!devices.manage'],
  warehouse_manager: ['products.read', 'suppliers.read', 'purchase.read', 'reception.*', 'stock.*', 'crates.*', 'warehouse.*', 'processing.*', 'packaging.*', 'market.read', 'reports.read', 'notifications.*', 'assistant.read'],
  warehouse_operator: ['products.read', 'reception.*', 'stock.read', 'stock.write', 'crates.*', 'warehouse.read', 'warehouse.write', 'processing.write', 'processing.read', 'packaging.write', 'packaging.read', 'notifications.read'],
  procurement_officer: ['products.*', 'suppliers.*', 'purchase.*', 'reception.read', 'stock.read', 'market.*', 'notifications.read', 'reports.read'],
  sales_manager: ['products.read', 'customers.*', 'sales.*', 'stock.read', 'stock.dispatch', 'market.*', 'reports.read', 'notifications.read', 'assistant.read'],
  accountant: ['products.read', 'suppliers.read', 'customers.read', 'purchase.read', 'sales.read', 'finance.*', 'stock.read', 'market.read', 'reports.read', 'notifications.read', 'assistant.read'],
};
export function can(role: Role, extra: string[], perm: string): boolean {
  const base = ROLE_PERMS[role] ?? [];
  const mod = perm.split('.')[0];
  if (base.includes(`!${perm}`)) return extra.includes(perm) || extra.includes(`${mod}.*`);
  return base.includes('*') || base.includes(perm) || base.includes(`${mod}.*`) || extra.includes(perm) || extra.includes(`${mod}.*`) || extra.includes('*');
}
