import { sql } from "drizzle-orm";
import type { Tx } from "@/db";
import { getTenant, type Ctx } from "./common";
import { lotProfitability, lotsInStock, marketPriceInfo, productProfitability, recommendations, stockByProduct, storageCostByLot } from "./analytics";
import { fmtKg, fmtMoney, fmtTons, r2 } from "@/lib/money";

/** Read-only data tools. The assistant (LLM or rule-based) can only call these; none of them writes anything. */
export const TOOL_DEFS = [
  { name: "get_stock_summary", description: "Current stock in kg/tons and value at cost, per product (optionally one product).", input_schema: { type: "object", properties: { product: { type: "string" } } } },
  { name: "get_product_locations", description: "Where a product is stored: cold room, location, crate, lot, grade and quantity.", input_schema: { type: "object", properties: { product: { type: "string" } }, required: ["product"] } },
  { name: "get_acquisition_cost", description: "Current acquisition (and processing/packaging) cost per kg for a product, by lot, plus accrued storage cost.", input_schema: { type: "object", properties: { product: { type: "string" } }, required: ["product"] } },
  { name: "get_potential_margins", description: "Products ranked by estimated potential margin per kg using the latest manually entered market prices.", input_schema: { type: "object", properties: {} } },
  { name: "list_lots", description: "Purchase lots currently in stock, optionally older than N days or for a product.", input_schema: { type: "object", properties: { olderThanDays: { type: "number" }, product: { type: "string" } } } },
  { name: "simulate_sale", description: "Estimated profit if all stock of a product is sold at a given price per kg (base currency).", input_schema: { type: "object", properties: { product: { type: "string" }, pricePerKg: { type: "number" } }, required: ["product", "pricePerKg"] } },
  { name: "attention_items", description: "Lots and items that need immediate attention (deadlines, risk, inspections, overdue payments).", input_schema: { type: "object", properties: {} } },
] as const;

type Args = Record<string, unknown>;
async function resolveProduct(tx: Tx, ctx: Ctx, name?: unknown): Promise<{ id: string; name: string } | null> {
  if (!name || typeof name !== "string") return null;
  const rows = (await tx.execute(sql`select id, name from products where tenant_id = ${ctx.tenantId}`)).rows as { id: string; name: string }[];
  const n = name.toLowerCase().trim();
  const sing = (x: string) => x.replace(/(ies)$/, "y").replace(/(es|s)$/, "");
  return rows.find((p) => p.name.toLowerCase() === n) ?? rows.find((p) => sing(p.name.toLowerCase()) === sing(n)) ?? rows.find((p) => p.name.toLowerCase().includes(n) || n.includes(p.name.toLowerCase())) ?? null;
}

export async function runTool(tx: Tx, ctx: Ctx, name: string, a: Args): Promise<unknown> {
  const t = await getTenant(tx, ctx); const base = t.baseCurrency;
  switch (name) {
    case "get_stock_summary": {
      const p = a.product ? await resolveProduct(tx, ctx, a.product) : null;
      if (a.product && !p) return { error: `No product matching "${a.product}"` };
      const rows = await stockByProduct(tx, ctx, p ? { productId: p.id } : {});
      return { currency: base, products: rows.map((r) => ({ product: r.name, kg: r2(r.kg), tons: r2(r.kg / 1000), valueAtCost: r2(r.value), lots: r.lots })), totalKg: r2(rows.reduce((s, r) => s + r.kg, 0)) };
    }
    case "get_product_locations": {
      const p = await resolveProduct(tx, ctx, a.product); if (!p) return { error: `No product matching "${a.product}"` };
      const rows = (await tx.execute(sql`select l.lot_no as lot, coalesce(g.name,'ungraded') as grade, coalesce(cr.name,'Receiving area') as room, coalesce(sl.label,'') as location, coalesce(c.code,'') as crate, b.stock_kind as kind, b.qty_kg::float8 as kg, b.units::float8 as units
        from inventory_balances b join purchase_lots l on l.id = b.lot_id left join grades g on g.id = b.grade_id left join cold_rooms cr on cr.id = b.cold_room_id left join storage_locations sl on sl.id = b.location_id left join crates c on c.id = b.crate_id
        where b.tenant_id = ${ctx.tenantId} and b.product_id = ${p.id} and (b.qty_kg > 0.0005 or b.units > 0.0005) order by room, lot`)).rows;
      return { product: p.name, placements: rows };
    }
    case "get_acquisition_cost": {
      const p = await resolveProduct(tx, ctx, a.product); if (!p) return { error: `No product matching "${a.product}"` };
      const lots = await lotsInStock(tx, ctx, { productId: p.id }); const storage = await storageCostByLot(tx, ctx);
      const kg = lots.reduce((s, l) => s + l.qtyKg, 0);
      return { product: p.name, currency: base, stockKg: r2(kg), avgCostPerKg: kg ? r2(lots.reduce((s, l) => s + l.valueBase, 0) / kg) : null, byLot: lots.map((l) => ({ lot: l.lotNo, kg: r2(l.qtyKg), costPerKg: l.qtyKg ? r2(l.valueBase / l.qtyKg) : null, storageCostAccrued: r2(storage.get(l.lotId) ?? 0) })), note: "Cost includes purchase price, attributable expenses and any processing/packaging costs; storage cost is an accrual estimate." };
    }
    case "get_potential_margins": {
      const prod = await productProfitability(tx, ctx, {});
      const ranked = prod.filter((x) => x.hasPotential && x.remainingKg > 0).map((x) => ({ product: x.name, remainingKg: r2(x.remainingKg), potentialProfit: r2(x.potential), potentialPerKg: r2(x.potential / x.remainingKg) })).sort((x, y) => y.potentialPerKg - x.potentialPerKg);
      return { currency: base, ranked, note: ranked.length ? "Estimate based on the latest manually entered market prices." : "No market prices have been entered, so potential margins cannot be estimated." };
    }
    case "list_lots": {
      const p = a.product ? await resolveProduct(tx, ctx, a.product) : null;
      const lots = (await lotsInStock(tx, ctx, p ? { productId: p.id } : {})).filter((l) => (a.olderThanDays ? l.ageDays > Number(a.olderThanDays) : true));
      return { lots: lots.map((l) => ({ lot: l.lotNo, product: l.productName, supplier: l.supplierName, ageDays: l.ageDays, kg: r2(l.qtyKg), daysToDeadline: l.daysToDeadline, locations: l.locations })) };
    }
    case "simulate_sale": {
      const p = await resolveProduct(tx, ctx, a.product); if (!p) return { error: `No product matching "${a.product}"` };
      const price = Number(a.pricePerKg); if (!(price >= 0)) return { error: "Invalid price" };
      const lots = await lotProfitability(tx, ctx, { productId: p.id });
      const kg = lots.reduce((s, l) => s + l.remainingKg, 0), cost = lots.reduce((s, l) => s + l.remainingValue, 0);
      const storage = lots.reduce((s, l) => s + l.storageCost, 0);
      return { product: p.name, currency: base, stockKg: r2(kg), revenue: r2(kg * price), costOfStock: r2(cost), storageCostAccrued: r2(storage), estimatedProfit: r2(kg * price - cost), estimatedProfitAfterStorage: r2(kg * price - cost - storage), isEstimate: true };
    }
    case "attention_items": {
      const recs = (await recommendations(tx, ctx, {})).filter((r) => r.risk !== "low" || r.needsInspection || r.action === "sell_now" || r.action === "sell_soon").slice(0, 12);
      const unpaid = (await tx.execute(sql`select 'supplier payment' as kind, p.reference as ref, p.due_date::text as due, (p.total_amount_base - p.paid_base)::float8 as amount from purchases p where p.tenant_id = ${ctx.tenantId} and p.status <> 'cancelled' and p.payment_status <> 'paid' and p.due_date < current_date + 3
        union all select 'customer overdue', i.reference, i.due_date::text, (i.total_base - i.paid_base)::float8 from invoices i where i.tenant_id = ${ctx.tenantId} and i.status in ('unpaid','partial') and i.due_date < current_date limit 20`)).rows;
      return { lots: recs.map((r) => ({ lot: r.lotNo, product: r.productName, kg: r2(r.qtyKg), action: r.action, risk: r.risk, daysToDeadline: r.daysToDeadline, reasons: r.reasons })), payments: unpaid };
    }
  }
  return { error: `Unknown tool ${name}` };
}

/* ---------------------- rule-based assistant (no AI needed) ---------------------- */
const word = (s: string, ...ws: string[]) => ws.some((w) => s.includes(w));
async function findProductInText(tx: Tx, ctx: Ctx, q: string) {
  const rows = (await tx.execute(sql`select id, name from products where tenant_id = ${ctx.tenantId}`)).rows as { id: string; name: string }[];
  const lower = q.toLowerCase();
  const sing = (x: string) => x.toLowerCase().replace(/(ies)$/, "y").replace(/(es|s)$/, "");
  return rows.find((p) => lower.includes(p.name.toLowerCase())) ?? rows.find((p) => lower.split(/[^\p{L}]+/u).some((w) => w && sing(w) === sing(p.name))) ?? null;
}

export async function answerRuleBased(tx: Tx, ctx: Ctx, question: string): Promise<{ answer: string; used: string[] }> {
  const q = question.toLowerCase();
  const t = await getTenant(tx, ctx); const base = t.baseCurrency; const m = (n: number) => fmtMoney(n, base);
  const prod = await findProductInText(tx, ctx, question);
  const used: string[] = [];
  const call = async (n: string, a: Args) => { used.push(n); return runTool(tx, ctx, n, a) as Promise<Record<string, any>>; }; // eslint-disable-line @typescript-eslint/no-explicit-any

  const sale = q.match(/(?:at|à|@)\s*([\d]+(?:[.,]\d+)?)\s*(?:tnd|eur|usd|sar|gbp|\/\s*kg|per kg|dt)?/);
  if (prod && sale && word(q, "profit", "sell", "vend", "bénéfice", "ربح") && word(q, "all", "tout", "كل")) {
    const r = await call("simulate_sale", { product: prod.name, pricePerKg: Number(sale[1].replace(",", ".")) });
    if (r.error) return { answer: r.error, used };
    return { used, answer: `Estimated profit if all ${prod.name} (${fmtKg(r.stockKg)}) were sold at ${sale[1]} ${base}/kg:\n• Revenue: ${m(r.revenue)}\n• Cost of stock (incl. expenses): ${m(r.costOfStock)}\n• Estimated profit: ${m(r.estimatedProfit)}\n• After accrued storage cost (${m(r.storageCostAccrued)}): ${m(r.estimatedProfitAfterStorage)}\nThis is an estimate — it assumes the entire stock sells at that price.` };
  }
  const older = q.match(/older than (\d+)\s*days?|plus de (\d+)\s*jours?|(\d+)\s*(?:days|jours)/);
  if (word(q, "lot") && older) {
    const days = Number(older[1] ?? older[2] ?? older[3]);
    const r = await call("list_lots", { olderThanDays: days, product: prod?.name });
    const lots = r.lots as { lot: string; product: string; ageDays: number; kg: number; locations: string }[];
    return { used, answer: lots.length ? `${lots.length} lot(s) in stock for more than ${days} days:\n` + lots.map((l) => `• ${l.lot} — ${l.product}, ${l.ageDays} days, ${fmtKg(l.kg)} (${l.locations})`).join("\n") : `No lot in stock is older than ${days} days.` };
  }
  if (word(q, "where", "stored", "located", "où", "stocké", "أين")) {
    if (!prod) return { used, answer: "Which product do you mean? Mention its name, e.g. “Where are my pomegranates stored?”" };
    const r = await call("get_product_locations", { product: prod.name });
    const pl = r.placements as { lot: string; grade: string; room: string; location: string; crate: string; kg: number; units: number; kind: string }[];
    return { used, answer: pl.length ? `${prod.name} is stored as follows:\n` + pl.map((p) => `• ${p.room}${p.location ? " / " + p.location : ""}${p.crate ? " · " + p.crate : ""} — lot ${p.lot}, ${p.grade}, ${fmtKg(p.kg)}${p.kind === "finished" ? ` (${p.units} packs)` : ""}`).join("\n") : `There is no ${prod.name} in stock.` };
  }
  if (word(q, "cost", "acquisition", "coût", "تكلفة")) {
    if (!prod) return { used, answer: "Which product? e.g. “What is the current acquisition cost of my oranges?”" };
    const r = await call("get_acquisition_cost", { product: prod.name });
    if (r.error) return { used, answer: r.error };
    return { used, answer: r.avgCostPerKg === null ? `No ${prod.name} in stock.` : `Current average cost of ${prod.name} in stock: ${m(r.avgCostPerKg)}/kg over ${fmtKg(r.stockKg)}.\n` + (r.byLot as { lot: string; kg: number; costPerKg: number; storageCostAccrued: number }[]).map((l) => `• ${l.lot}: ${m(l.costPerKg)}/kg (${fmtKg(l.kg)}), storage accrued ${m(l.storageCostAccrued)}`).join("\n") + `\nCost includes purchase price, attributable expenses and processing/packaging; storage cost is an accrual estimate.` };
  }
  if (word(q, "margin", "marge", "هامش") ) {
    const r = await call("get_potential_margins", {});
    const rk = r.ranked as { product: string; potentialPerKg: number; potentialProfit: number; remainingKg: number }[];
    return { used, answer: rk.length ? `Products by estimated potential margin per kg (based on your latest entered market prices):\n` + rk.map((x, i) => `${i + 1}. ${x.product}: ${m(x.potentialPerKg)}/kg → ${m(x.potentialProfit)} on ${fmtKg(x.remainingKg)}`).join("\n") : String(r.note) };
  }
  if (word(q, "attention", "urgent", "immediate", "require", "priorit", "urgence")) {
    const r = await call("attention_items", {});
    const lots = r.lots as { lot: string; product: string; kg: number; action: string; risk: string; reasons: string[] }[]; const pays = r.payments as { kind: string; ref: string; due: string; amount: number }[];
    const parts = lots.map((l) => `• ${l.lot} (${l.product}, ${fmtKg(l.kg)}): ${l.action.replace("_", " ")} — ${l.reasons.join("; ") || "review"}`).concat(pays.map((p) => `• ${p.kind} ${p.ref}, ${m(p.amount)} due ${p.due}`));
    return { used, answer: parts.length ? `Items needing attention:\n${parts.join("\n")}` : "Nothing urgent right now." };
  }
  if (word(q, "how many", "how much", "combien", "stock", "tons", "tonnes", "tonnes", "كم")) {
    const r = await call("get_stock_summary", { product: prod?.name });
    if (r.error) return { used, answer: r.error };
    const ps = r.products as { product: string; kg: number; tons: number; valueAtCost: number }[];
    if (prod) return { used, answer: ps[0] ? `You currently hold ${fmtTons(ps[0].kg * 1)} (${fmtKg(ps[0].kg)}) of ${prod.name}, valued at ${m(ps[0].valueAtCost)} at cost.` : `You have no ${prod.name} in stock.` };
    return { used, answer: ps.length ? `Current stock (${fmtKg(r.totalKg)} total):\n` + ps.map((p) => `• ${p.product}: ${fmtTons(p.kg)} (${m(p.valueAtCost)} at cost)`).join("\n") : "The warehouse is empty." };
  }
  return { used, answer: "I can answer questions about your own data, for example:\n• How many tons of apples do I currently have?\n• Where are my pomegranates stored?\n• What is the current acquisition cost of my oranges?\n• Which products have the highest potential margins?\n• Show me all purchase lots older than 30 days.\n• What will be my profit if I sell all my dates at 5 TND/kg?\n• Which products require immediate attention?" };
}

/* ---------------------- optional LLM mode ---------------------- */
export async function answerWithLlm(tx: Tx, ctx: Ctx, question: string): Promise<{ answer: string; used: string[] } | null> {
  const key = process.env.ANTHROPIC_API_KEY; if (!key) return null;
  const used: string[] = [];
  const t = await getTenant(tx, ctx);
  const system = `You are the read-only business assistant of SmartManager Agri-Business for the company "${t.name}" (base currency ${t.baseCurrency}). Answer ONLY from tool results; never invent numbers. You cannot create or modify any record — if asked to, explain that changes must be made in the application. Mark forecasts as estimates. Answer in the language of the question, concisely.`;
  const messages: { role: string; content: unknown }[] = [{ role: "user", content: question.slice(0, 600) }];
  for (let i = 0; i < 5; i++) {
    const res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: process.env.AI_MODEL ?? "claude-sonnet-5-5", max_tokens: 1024, system, tools: TOOL_DEFS, messages }) });
    if (!res.ok) return null;
    const data = (await res.json()) as { stop_reason: string; content: { type: string; text?: string; id?: string; name?: string; input?: Args }[] };
    if (data.stop_reason !== "tool_use") return { answer: data.content.filter((c) => c.type === "text").map((c) => c.text).join("\n").trim() || "…", used };
    messages.push({ role: "assistant", content: data.content });
    const results = [];
    for (const c of data.content.filter((x) => x.type === "tool_use")) { used.push(c.name!); results.push({ type: "tool_result", tool_use_id: c.id, content: JSON.stringify(await runTool(tx, ctx, c.name!, c.input ?? {})) }); }
    messages.push({ role: "user", content: results });
  }
  return null;
}

export async function ask(tx: Tx, ctx: Ctx, question: string, useLlm: boolean) {
  if (useLlm) { try { const r = await answerWithLlm(tx, ctx, question); if (r) return { ...r, mode: "ai" as const }; } catch (e) { console.error("[assistant] llm failed", (e as Error).message); } }
  return { ...(await answerRuleBased(tx, ctx, question)), mode: "rules" as const };
}
