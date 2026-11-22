import { LayoutDashboard, Package, ShoppingCart, Truck, ClipboardCheck, Warehouse, Container, Snowflake, Cog, Boxes, LineChart, Receipt, Users, Landmark, FileBarChart, Bell, Bot, UserCog, Settings, PackageCheck, type LucideIcon } from 'lucide-react';

export interface NavItem { id: string; icon: LucideIcon; perm: string }
/** The 20 sections. `perm` is the read permission needed to see the section. */
export const NAV: NavItem[] = [
  { id: 'dashboard', icon: LayoutDashboard, perm: 'stock.read' }, { id: 'products', icon: Package, perm: 'products.read' }, { id: 'purchases', icon: ShoppingCart, perm: 'purchase.read' },
  { id: 'suppliers', icon: Truck, perm: 'suppliers.read' }, { id: 'reception', icon: ClipboardCheck, perm: 'reception.write' }, { id: 'inventory', icon: Boxes, perm: 'stock.read' },
  { id: 'crates', icon: Container, perm: 'crates.read' }, { id: 'warehouses', icon: Warehouse, perm: 'warehouse.read' }, { id: 'coldrooms', icon: Snowflake, perm: 'warehouse.read' },
  { id: 'processing', icon: Cog, perm: 'processing.read' }, { id: 'packaging', icon: PackageCheck, perm: 'packaging.read' }, { id: 'market', icon: LineChart, perm: 'market.read' },
  { id: 'sales', icon: Receipt, perm: 'sales.read' }, { id: 'customers', icon: Users, perm: 'customers.read' }, { id: 'finance', icon: Landmark, perm: 'finance.read' },
  { id: 'reports', icon: FileBarChart, perm: 'reports.read' }, { id: 'notifications', icon: Bell, perm: 'notifications.read' }, { id: 'assistant', icon: Bot, perm: 'assistant.read' },
  { id: 'employees', icon: UserCog, perm: 'users.manage' }, { id: 'settings', icon: Settings, perm: '' },
];
/** Mirror of the server's role → permission map, used only to hide sections the user cannot open (the server enforces it). */
const ROLE: Record<string, string[]> = {
  owner: ['*'], general_manager: ['*', '!users.manage'],
  warehouse_manager: ['products.read', 'suppliers.read', 'purchase.read', 'reception.*', 'stock.*', 'crates.*', 'warehouse.*', 'processing.*', 'packaging.*', 'market.read', 'reports.read', 'notifications.*', 'assistant.read'],
  warehouse_operator: ['products.read', 'reception.*', 'stock.read', 'stock.write', 'crates.*', 'warehouse.read', 'warehouse.write', 'processing.write', 'processing.read', 'packaging.write', 'packaging.read', 'notifications.read'],
  procurement_officer: ['products.*', 'suppliers.*', 'purchase.*', 'reception.read', 'stock.read', 'market.*', 'notifications.read', 'reports.read'],
  sales_manager: ['products.read', 'customers.*', 'sales.*', 'stock.read', 'stock.dispatch', 'market.*', 'reports.read', 'notifications.read', 'assistant.read'],
  accountant: ['products.read', 'suppliers.read', 'customers.read', 'purchase.read', 'sales.read', 'finance.*', 'stock.read', 'market.read', 'reports.read', 'notifications.read', 'assistant.read'],
};
export function canDo(role: string, perm: string): boolean {
  if (!perm) return true; const b = ROLE[role] ?? []; const mod = perm.split('.')[0];
  if (b.includes(`!${perm}`)) return false;
  return b.includes('*') || b.includes(perm) || b.includes(`${mod}.*`);
}
export const DEFAULT_SHORTCUTS = ['reception', 'sales', 'inventory', 'crates'];
