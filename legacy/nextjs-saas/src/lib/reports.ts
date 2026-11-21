import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/db";
import type { Ctx } from "@/services/common";
import { getTenant } from "@/services/common";
import { coldRoomOccupancy, companySummary, lotProfitability, lotsInStock, productProfitability, stockAging, type Filters } from "@/services/analytics";

export type ColType = "text" | "number" | "money" | "kg" | "date" | "pct";
export interface Report { key: string; title: string; subtitle?: string; columns: { key: string; label: string; type: ColType }[]; rows: Record<string, string | number | null>[]; totals?: Record<string, number | string>; currency: string; }
export interface ReportDef { key: string; title: string; description: string; module: string; filters: ("from" | "to" | "productId" | "supplierId" | "customerId")[]; build: (tx: Tx, ctx: Ctx, f: Filters) => Promise<Omit<Report, "key" | "title" | "currency">>; }

const q = async <T>(tx: Tx, query: ReturnType<typeof sql>) => (await tx.execute(query)).rows as T[];
const d = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
const u = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
const sum = (rows: Record<string, unknown>[], k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);

export const REPORTS: ReportDef[] = [
  { key: "inventory", title: "Inventory report", description: "Current stock by lot, grade and location with value at cost.", module: "inventory", filters: ["productId"],
    build: async (tx, ctx, f) => {
      const p = u(f.productId);
      const rows = await q<Record<string, string | number | null>>(tx, sql`select l.lot_no as lot, pr.name as product, coalesce(g.name,'—') as grade, coalesce(cr.name,'Receiving area') as location, coalesce(c.code,'') as crate, b.stock_kind as kind, b.qty_kg::float8 as kg, b.units::float8 as units, b.value_base::float8 as value
        from inventory_balances b join purchase_lots l on l.id = b.lot_id join products pr on pr.id = b.product_id left join grades g on g.id = b.grade_id left join cold_rooms cr on cr.id = b.cold_room_id left join crates c on c.id = b.crate_id
        where b.tenant_id = ${ctx.tenantId} and (b.qty_kg > 0.0005 or b.units > 0.0005) ${p ? sql`and b.product_id = ${p}` : sql``} order by pr.name, l.lot_no`);
      return { columns: [{ key: "lot", label: "Lot", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "grade", label: "Grade", type: "text" }, { key: "kind", label: "Type", type: "text" }, { key: "location", label: "Location", type: "text" }, { key: "crate", label: "Crate", type: "text" }, { key: "units", label: "Units", type: "number" }, { key: "kg", label: "Quantity (kg)", type: "kg" }, { key: "value", label: "Value at cost", type: "money" }], rows, totals: { kg: sum(rows, "kg"), value: sum(rows, "value") } };
    } },
  { key: "stock-aging", title: "Stock aging report", description: "Lots in stock with age, storage deadline and cost.", module: "inventory", filters: ["productId"],
    build: async (tx, ctx, f) => {
      const lots = await lotsInStock(tx, ctx, f);
      const rows = lots.map((l) => ({ lot: l.lotNo, product: l.productName, supplier: l.supplierName, received: l.receivedAt?.slice(0, 10) ?? null, age: l.ageDays, deadline: l.storageDeadline, left: l.daysToDeadline, kg: l.qtyKg, value: l.valueBase })).sort((a, b) => b.age - a.age);
      const buckets = await stockAging(tx, ctx, f);
      return { subtitle: buckets.map((b) => `${b.bucket}: ${b.kg} kg`).join("  |  "), columns: [{ key: "lot", label: "Lot", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "received", label: "Received", type: "date" }, { key: "age", label: "Age (days)", type: "number" }, { key: "deadline", label: "Storage deadline", type: "date" }, { key: "left", label: "Days left", type: "number" }, { key: "kg", label: "Quantity (kg)", type: "kg" }, { key: "value", label: "Value at cost", type: "money" }], rows, totals: { kg: sum(rows, "kg"), value: sum(rows, "value") } };
    } },
  { key: "purchases", title: "Purchase report", description: "All purchases with costs and payment status.", module: "purchases", filters: ["from", "to", "productId", "supplierId"],
    build: async (tx, ctx, f) => {
      const [from, to, p, s] = [d(f.from), d(f.to), u(f.productId), u(f.supplierId)];
      const rows = await q<Record<string, string | number | null>>(tx, sql`select p.reference as ref, l.lot_no as lot, p.purchase_date::text as date, s.name as supplier, pr.name as product, p.quantity_kg::float8 as kg, p.price_per_kg::float8 as price, p.currency, p.total_amount::float8 as total, p.total_amount_base::float8 as base, p.paid_base::float8 as paid, (p.total_amount_base - p.paid_base)::float8 as due, p.payment_status as status
        from purchases p join purchase_lots l on l.purchase_id = p.id join suppliers s on s.id = p.supplier_id join products pr on pr.id = p.product_id where p.tenant_id = ${ctx.tenantId} and p.status <> 'cancelled' ${from ? sql`and p.purchase_date >= ${from}` : sql``} ${to ? sql`and p.purchase_date <= ${to}` : sql``} ${p ? sql`and p.product_id = ${p}` : sql``} ${s ? sql`and p.supplier_id = ${s}` : sql``} order by p.purchase_date desc`);
      return { columns: [{ key: "ref", label: "Reference", type: "text" }, { key: "lot", label: "Lot", type: "text" }, { key: "date", label: "Date", type: "date" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "kg", label: "Quantity (kg)", type: "kg" }, { key: "price", label: "Price / kg", type: "number" }, { key: "currency", label: "Cur.", type: "text" }, { key: "total", label: "Total (orig.)", type: "number" }, { key: "base", label: "Total (base)", type: "money" }, { key: "paid", label: "Paid (base)", type: "money" }, { key: "due", label: "Outstanding", type: "money" }, { key: "status", label: "Payment", type: "text" }], rows, totals: { kg: sum(rows, "kg"), base: sum(rows, "base"), paid: sum(rows, "paid"), due: sum(rows, "due") } };
    } },
  { key: "purchase-lots", title: "Purchase lot report", description: "Per-lot cost, quantities, losses and profitability.", module: "purchases", filters: ["productId", "supplierId", "from", "to"],
    build: async (tx, ctx, f) => {
      const lots = await lotProfitability(tx, ctx, f);
      const rows = lots.map((l) => ({ lot: l.lotNo, product: l.productName, supplier: l.supplierName, accepted: l.acceptedKg, cost: l.acquisitionCost, storage: l.storageCost, revenue: l.revenue, cogs: l.cogs, loss: l.lossValue, profit: l.realizedProfit, remaining: l.remainingKg, potential: l.potentialProfit }));
      return { subtitle: "Realized figures are confirmed; potential profit is an estimate from manually entered market prices.", columns: [{ key: "lot", label: "Lot", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "supplier", label: "Supplier", type: "text" }, { key: "accepted", label: "Accepted kg", type: "kg" }, { key: "cost", label: "Acquisition cost", type: "money" }, { key: "storage", label: "Storage cost (est.)", type: "money" }, { key: "revenue", label: "Revenue", type: "money" }, { key: "cogs", label: "COGS", type: "money" }, { key: "loss", label: "Loss value", type: "money" }, { key: "profit", label: "Realized profit", type: "money" }, { key: "remaining", label: "Remaining kg", type: "kg" }, { key: "potential", label: "Potential profit (est.)", type: "money" }], rows, totals: { cost: sum(rows, "cost"), revenue: sum(rows, "revenue"), cogs: sum(rows, "cogs"), profit: sum(rows, "profit"), remaining: sum(rows, "remaining") } };
    } },
  { key: "supplier-statements", title: "Supplier statements", description: "Purchases, payments and outstanding balance per supplier.", module: "suppliers", filters: ["supplierId"],
    build: async (tx, ctx, f) => {
      const s = u(f.supplierId);
      const rows = await q<Record<string, string | number | null>>(tx, sql`select s.name as supplier, count(p.id)::int as purchases, coalesce(sum(p.total_amount_base),0)::float8 as total, coalesce(sum(p.paid_base),0)::float8 as paid, coalesce(sum(p.total_amount_base - p.paid_base),0)::float8 as due from suppliers s left join purchases p on p.supplier_id = s.id and p.status <> 'cancelled' where s.tenant_id = ${ctx.tenantId} ${s ? sql`and s.id = ${s}` : sql``} group by s.id order by due desc`);
      return { columns: [{ key: "supplier", label: "Supplier", type: "text" }, { key: "purchases", label: "Purchases", type: "number" }, { key: "total", label: "Total purchased", type: "money" }, { key: "paid", label: "Paid", type: "money" }, { key: "due", label: "Outstanding", type: "money" }], rows, totals: { total: sum(rows, "total"), paid: sum(rows, "paid"), due: sum(rows, "due") } };
    } },
  { key: "customer-statements", title: "Customer statements", description: "Invoices, payments and outstanding balance per customer.", module: "customers", filters: ["customerId"],
    build: async (tx, ctx, f) => {
      const c = u(f.customerId);
      const rows = await q<Record<string, string | number | null>>(tx, sql`select c.name as customer, count(i.id)::int as invoices, coalesce(sum(i.total_base),0)::float8 as total, coalesce(sum(i.paid_base),0)::float8 as paid, coalesce(sum(i.total_base - i.paid_base),0)::float8 as due from customers c left join invoices i on i.customer_id = c.id and i.status <> 'void' where c.tenant_id = ${ctx.tenantId} ${c ? sql`and c.id = ${c}` : sql``} group by c.id order by due desc`);
      return { columns: [{ key: "customer", label: "Customer", type: "text" }, { key: "invoices", label: "Invoices", type: "number" }, { key: "total", label: "Total invoiced", type: "money" }, { key: "paid", label: "Paid", type: "money" }, { key: "due", label: "Outstanding", type: "money" }], rows, totals: { total: sum(rows, "total"), paid: sum(rows, "paid"), due: sum(rows, "due") } };
    } },
  { key: "cold-room-occupancy", title: "Cold room occupancy", description: "Capacity, occupancy and latest readings per cold room.", module: "warehouses", filters: [],
    build: async (tx, ctx) => {
      const r = await coldRoomOccupancy(tx, ctx);
      const rows = r.map((x) => ({ warehouse: x.warehouse, room: x.name, status: x.status, capacity: x.capacityKg, used: x.usedKg, pct: x.capacityKg ? (x.usedKg / x.capacityKg) * 100 : 0, crates: x.crates, temp: x.currentTemp, hum: x.currentHumidity }));
      return { columns: [{ key: "warehouse", label: "Warehouse", type: "text" }, { key: "room", label: "Cold room", type: "text" }, { key: "status", label: "Status", type: "text" }, { key: "capacity", label: "Capacity (kg)", type: "kg" }, { key: "used", label: "Occupied (kg)", type: "kg" }, { key: "pct", label: "Occupancy", type: "pct" }, { key: "crates", label: "Crates", type: "number" }, { key: "temp", label: "Temp °C", type: "number" }, { key: "hum", label: "Humidity %", type: "number" }], rows, totals: { capacity: sum(rows, "capacity"), used: sum(rows, "used") } };
    } },
  { key: "crate-inventory", title: "Crate inventory", description: "Every crate with status, content and location.", module: "crates", filters: [],
    build: async (tx, ctx) => {
      const rows = await q<Record<string, string | number | null>>(tx, sql`select c.code, ct.name as type, c.status, coalesce(p.name,'') as product, coalesce(l.lot_no,'') as lot, c.net_kg::float8 as kg, coalesce(cr.name,'') as room, c.loaded_at::date::text as loaded from crates c join crate_types ct on ct.id = c.type_id left join products p on p.id = c.product_id left join purchase_lots l on l.id = c.lot_id left join cold_rooms cr on cr.id = c.cold_room_id where c.tenant_id = ${ctx.tenantId} order by c.code`);
      return { columns: [{ key: "code", label: "Crate", type: "text" }, { key: "type", label: "Type", type: "text" }, { key: "status", label: "Status", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "lot", label: "Lot", type: "text" }, { key: "kg", label: "Net kg", type: "kg" }, { key: "room", label: "Cold room", type: "text" }, { key: "loaded", label: "Loaded", type: "date" }], rows, totals: { kg: sum(rows, "kg") } };
    } },
  { key: "crate-movements", title: "Crate movement history", description: "Complete log of crate loads, unloads, transfers and status changes.", module: "crates", filters: ["from", "to"],
    build: async (tx, ctx, f) => {
      const [from, to] = [d(f.from), d(f.to)];
      const rows = await q<Record<string, string | number | null>>(tx, sql`select to_char(m.created_at,'YYYY-MM-DD HH24:MI') as at, c.code, m.type, coalesce(m.from_status,'') as "from", coalesce(m.to_status,'') as "to", coalesce(l.lot_no,'') as lot, m.kg::float8 as kg, coalesce(m.note,'') as note from crate_movements m join crates c on c.id = m.crate_id left join purchase_lots l on l.id = m.lot_id where m.tenant_id = ${ctx.tenantId} ${from ? sql`and m.created_at >= ${from}::date` : sql``} ${to ? sql`and m.created_at < ${to}::date + 1` : sql``} order by m.created_at desc limit 5000`);
      return { columns: [{ key: "at", label: "Date", type: "text" }, { key: "code", label: "Crate", type: "text" }, { key: "type", label: "Event", type: "text" }, { key: "from", label: "From status", type: "text" }, { key: "to", label: "To status", type: "text" }, { key: "lot", label: "Lot", type: "text" }, { key: "kg", label: "Weight kg", type: "kg" }, { key: "note", label: "Note", type: "text" }], rows };
    } },
  { key: "losses", title: "Product losses", description: "Spoilage, damage and sorting losses with value.", module: "inventory", filters: ["from", "to", "productId"],
    build: async (tx, ctx, f) => {
      const [from, to, p] = [d(f.from), d(f.to), u(f.productId)];
      const a = await q<Record<string, string | number | null>>(tx, sql`select to_char(t.created_at,'YYYY-MM-DD') as date, t.type as kind, pr.name as product, l.lot_no as lot, (-t.qty_kg)::float8 as kg, (-t.value_base)::float8 as value, coalesce(t.reason,'') as reason from inventory_transactions t join purchase_lots l on l.id = t.lot_id join products pr on pr.id = t.product_id where t.tenant_id = ${ctx.tenantId} and t.type in ('loss','damage') ${from ? sql`and t.created_at >= ${from}::date` : sql``} ${to ? sql`and t.created_at < ${to}::date + 1` : sql``} ${p ? sql`and t.product_id = ${p}` : sql``}`);
      const b = await q<Record<string, string | number | null>>(tx, sql`select po.processed_at::text as date, 'sorting ' || pl.direction as kind, pr.name as product, l.lot_no as lot, pl.kg::float8 as kg, pl.value_base::float8 as value, po.reference as reason from processing_lines pl join processing_operations po on po.id = pl.operation_id join purchase_lots l on l.id = pl.lot_id join products pr on pr.id = po.product_id where pl.tenant_id = ${ctx.tenantId} and pl.direction in ('loss','damaged') ${from ? sql`and po.processed_at >= ${from}` : sql``} ${to ? sql`and po.processed_at <= ${to}` : sql``} ${p ? sql`and po.product_id = ${p}` : sql``}`);
      const rows = [...a, ...b].sort((x, y) => String(y.date).localeCompare(String(x.date)));
      return { columns: [{ key: "date", label: "Date", type: "date" }, { key: "kind", label: "Type", type: "text" }, { key: "product", label: "Product", type: "text" }, { key: "lot", label: "Lot", type: "text" }, { key: "kg", label: "Quantity kg", type: "kg" }, { key: "value", label: "Value at cost", type: "money" }, { key: "reason", label: "Reason / ref", type: "text" }], rows, totals: { kg: sum(rows, "kg"), value: sum(rows, "value") } };
    } },
  { key: "processing", title: "Processing report", description: "Sorting and grading operations with yields and losses.", module: "processing", filters: ["from", "to", "productId"],
    build: async (tx, ctx, f) => {
      const [from, to, p] = [d(f.from), d(f.to), u(f.productId)];
      const rows = await q<Record<string, string | number | null>>(tx, sql`select o.reference as ref, o.processed_at::text as date, pr.name as product, o.input_kg::float8 as input, o.output_kg::float8 as output, o.loss_kg::float8 as loss, o.damaged_kg::float8 as damaged, case when o.input_kg > 0 then (o.loss_kg + o.damaged_kg) / o.input_kg * 100 else 0 end::float8 as lossPct, o.expense_base::float8 as expense, coalesce(o.employees,'') as employees from processing_operations o join products pr on pr.id = o.product_id where o.tenant_id = ${ctx.tenantId} ${from ? sql`and o.processed_at >= ${from}` : sql``} ${to ? sql`and o.processed_at <= ${to}` : sql``} ${p ? sql`and o.product_id = ${p}` : sql``} order by o.processed_at desc`);
      return { columns: [{ key: "ref", label: "Reference", type: "text" }, { key: "date", label: "Date", type: "date" }, { key: "product", label: "Product", type: "text" }, { key: "input", label: "Input kg", type: "kg" }, { key: "output", label: "Output kg", type: "kg" }, { key: "loss", label: "Loss kg", type: "kg" }, { key: "damaged", label: "Damaged kg", type: "kg" }, { key: "losspct", label: "Loss %", type: "pct" }, { key: "expense", label: "Expenses", type: "money" }, { key: "employees", label: "Employees", type: "text" }], rows, totals: { input: sum(rows, "input"), output: sum(rows, "output"), loss: sum(rows, "loss"), expense: sum(rows, "expense") } };
    } },
  { key: "packaging", title: "Packaging report", description: "Packaging operations with cost per kg and per unit.", module: "packaging", filters: ["from", "to", "productId"],
    build: async (tx, ctx, f) => {
      const [from, to, p] = [d(f.from), d(f.to), u(f.productId)];
      const rows = await q<Record<string, string | number | null>>(tx, sql`select o.reference as ref, o.packaged_at::text as date, pr.name as product, coalesce(g.name,'') as grade, o.units::float8 as units, o.net_kg_per_unit::float8 as unitkg, o.input_kg::float8 as input, o.material_cost_base::float8 as material, o.labor_cost_base::float8 as labor, o.processing_cost_base::float8 as processing, o.total_cost_base::float8 as total, o.cost_per_kg_base::float8 as perkg, o.cost_per_unit_base::float8 as perunit from packaging_operations o join products pr on pr.id = o.product_id left join grades g on g.id = o.grade_id where o.tenant_id = ${ctx.tenantId} ${from ? sql`and o.packaged_at >= ${from}` : sql``} ${to ? sql`and o.packaged_at <= ${to}` : sql``} ${p ? sql`and o.product_id = ${p}` : sql``} order by o.packaged_at desc`);
      return { columns: [{ key: "ref", label: "Reference", type: "text" }, { key: "date", label: "Date", type: "date" }, { key: "product", label: "Product", type: "text" }, { key: "grade", label: "Grade", type: "text" }, { key: "units", label: "Units", type: "number" }, { key: "unitkg", label: "Kg / unit", type: "number" }, { key: "input", label: "Input kg", type: "kg" }, { key: "material", label: "Material", type: "money" }, { key: "labor", label: "Labor", type: "money" }, { key: "processing", label: "Processing", type: "money" }, { key: "total", label: "Total cost", type: "money" }, { key: "perkg", label: "Cost / kg", type: "money" }, { key: "perunit", label: "Cost / unit", type: "money" }], rows, totals: { units: sum(rows, "units"), input: sum(rows, "input"), total: sum(rows, "total") } };
    } },
  { key: "sales", title: "Sales report", description: "Sales orders, delivered value and collection status.", module: "sales", filters: ["from", "to", "customerId"],
    build: async (tx, ctx, f) => {
      const [from, to, c] = [d(f.from), d(f.to), u(f.customerId)];
      const rows = await q<Record<string, string | number | null>>(tx, sql`select o.reference as ref, o.order_date::text as date, cu.name as customer, o.sale_type as type, o.status, o.currency, o.total::float8 as total, o.total_base::float8 as base, coalesce((select sum(total_base) from invoices i where i.order_id = o.id and i.status <> 'void'),0)::float8 as invoiced, coalesce((select sum(paid_base) from invoices i where i.order_id = o.id and i.status <> 'void'),0)::float8 as paid from sales_orders o join customers cu on cu.id = o.customer_id where o.tenant_id = ${ctx.tenantId} and o.status <> 'cancelled' ${from ? sql`and o.order_date >= ${from}` : sql``} ${to ? sql`and o.order_date <= ${to}` : sql``} ${c ? sql`and o.customer_id = ${c}` : sql``} order by o.order_date desc`);
      return { columns: [{ key: "ref", label: "Reference", type: "text" }, { key: "date", label: "Date", type: "date" }, { key: "customer", label: "Customer", type: "text" }, { key: "type", label: "Type", type: "text" }, { key: "status", label: "Status", type: "text" }, { key: "currency", label: "Cur.", type: "text" }, { key: "total", label: "Total (orig.)", type: "number" }, { key: "base", label: "Total (base)", type: "money" }, { key: "invoiced", label: "Invoiced", type: "money" }, { key: "paid", label: "Paid", type: "money" }], rows, totals: { base: sum(rows, "base"), invoiced: sum(rows, "invoiced"), paid: sum(rows, "paid") } };
    } },
  { key: "financial", title: "Financial report", description: "Revenue, cost of goods sold, gross profit, operating expenses and net result.", module: "finance", filters: ["from", "to"],
    build: async (tx, ctx, f) => {
      const s = await companySummary(tx, ctx, f);
      const cash = await q<{ inflow: number; outflow: number }>(tx, sql`select coalesce(sum(case when direction='in' then amount_base end),0)::float8 as inflow, coalesce(sum(case when direction='out' then amount_base end),0)::float8 as outflow from payments where tenant_id = ${ctx.tenantId} ${d(f.from) ? sql`and paid_at >= ${d(f.from)}` : sql``} ${d(f.to) ? sql`and paid_at <= ${d(f.to)}` : sql``}`);
      const paidExp = await q<{ v: number }>(tx, sql`select coalesce(sum(amount_base),0)::float8 as v from expenses where tenant_id = ${ctx.tenantId} and paid ${d(f.from) ? sql`and expense_date >= ${d(f.from)}` : sql``} ${d(f.to) ? sql`and expense_date <= ${d(f.to)}` : sql``}`);
      const c = cash[0];
      const rows = [
        { item: "Sales revenue (delivered)", value: s.revenue }, { item: "Cost of goods sold", value: -s.cogs }, { item: "Gross profit", value: s.grossProfit }, { item: "Operating expenses", value: -s.operatingExpenses }, { item: "Net operating result", value: s.netOperatingResult },
        { item: "Purchases (acquisition spend)", value: s.purchasesTotal }, { item: "Accounts payable (suppliers)", value: s.supplierOutstanding }, { item: "Accounts receivable (customers)", value: s.customerOutstanding }, { item: "Inventory value at cost", value: s.inventoryValue },
        { item: "Cash in (customer payments)", value: c.inflow }, { item: "Cash out (supplier payments + paid expenses)", value: -(c.outflow + paidExp[0].v) }, { item: "Net cash flow", value: c.inflow - c.outflow - paidExp[0].v },
      ];
      return { subtitle: "Revenue is recognized at delivery; COGS is the ledger cost of delivered goods. Inventory valuation is at cost (confirmed).", columns: [{ key: "item", label: "Item", type: "text" }, { key: "value", label: "Amount", type: "money" }], rows };
    } },
  { key: "profitability", title: "Profitability report", description: "Profit by product, with potential profit estimates on remaining stock.", module: "finance", filters: ["from", "to", "productId"],
    build: async (tx, ctx, f) => {
      const p = await productProfitability(tx, ctx, f);
      const rows = p.map((x) => ({ product: x.name, revenue: x.revenue, cogs: x.cogs, storage: x.storage, realized: x.realized, margin: x.revenue ? (x.realized / x.revenue) * 100 : null, loss: x.loss, remaining: x.remainingKg, value: x.remainingValue, potential: x.hasPotential ? x.potential : null }));
      return { subtitle: "Potential profit is an estimate based on manually entered market prices and accrued storage costs.", columns: [{ key: "product", label: "Product", type: "text" }, { key: "revenue", label: "Revenue", type: "money" }, { key: "cogs", label: "COGS", type: "money" }, { key: "storage", label: "Storage cost (est.)", type: "money" }, { key: "realized", label: "Realized profit", type: "money" }, { key: "margin", label: "Margin %", type: "pct" }, { key: "loss", label: "Loss value", type: "money" }, { key: "remaining", label: "Remaining kg", type: "kg" }, { key: "value", label: "Remaining value", type: "money" }, { key: "potential", label: "Potential profit (est.)", type: "money" }], rows, totals: { revenue: sum(rows, "revenue"), cogs: sum(rows, "cogs"), realized: sum(rows, "realized") } };
    } },
];

export async function buildReport(tx: Tx, ctx: Ctx, key: string, f: Filters): Promise<Report | null> {
  const def = REPORTS.find((r) => r.key === key); if (!def) return null;
  const t = await getTenant(tx, ctx);
  return { key, title: def.title, currency: t.baseCurrency, ...(await def.build(tx, ctx, f)) };
}
