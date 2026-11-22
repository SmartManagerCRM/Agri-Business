import { BusinessError } from './errors.js';
import { addStock, allocateStock, docNo, mustLocation, mustProduct, nextSeq, posInt, split, yearOf, type Taken } from './stock.js';
import type { Op } from './ops.js';

const n = (v: unknown) => Number(v);
interface LotAgg { lotId: string; qty: number; cost: number; receivedAt: number; deadline: number | null; locationId: string }
function byLot(taken: Taken[]): LotAgg[] {
  const m = new Map<string, LotAgg>();
  for (const t of taken) {
    const cur = m.get(t.lotId) ?? { lotId: t.lotId, qty: 0, cost: 0, receivedAt: t.receivedAt, deadline: t.deadline, locationId: t.locationId };
    cur.qty += t.qty; cur.cost += t.cost; cur.receivedAt = Math.min(cur.receivedAt, t.receivedAt);
    cur.deadline = cur.deadline === null ? t.deadline : t.deadline === null ? cur.deadline : Math.min(cur.deadline, t.deadline);
    m.set(t.lotId, cur);
  }
  return [...m.values()];
}

export const PRODUCTION_OPS: Record<string, Op> = {
  /**
   * Sorting/grading: inputs → graded outputs + losses. Mass must balance exactly. Every output stays tied to the
   * lot it came from, and each lot's cost (plus its share of processing expense) lands only on that lot's outputs.
   */
  'processing.run': { perm: 'processing.write', run: async (tx, a, p, opId, c) => {
    const at = n(p.performedAt ?? c.now()); await mustProduct(tx, a, p.productId);
    if (!Array.isArray(p.inputs) || !p.inputs.length) throw new BusinessError('missing_field', 'at least one input is required');
    if (!Array.isArray(p.outputs) || !p.outputs.length) throw new BusinessError('missing_field', 'at least one output is required');
    const taken: Taken[] = [];
    for (const [i, spec] of p.inputs.entries())
      taken.push(...(await allocateStock(tx, a, `${opId}:i${i}`, 'PROCESS_IN', { productId: p.productId, grade: spec.grade, lotId: spec.lotId, locationId: spec.locationId, packFormat: 'bulk' }, posInt(spec.qtyG, 'input qtyG'), at, p.strategy)));
    const lots = byLot(taken); const totalIn = lots.reduce((s, l) => s + l.qty, 0), inCost = lots.reduce((s, l) => s + l.cost, 0);
    // merge outputs that share grade+location so each bucket is written once
    const outMap = new Map<string, { grade: string; locationId: string; qty: number }>();
    for (const o of p.outputs) {
      const loc = await mustLocation(tx, a, o.locationId); const g = String(o.grade ?? '').trim(); if (!g) throw new BusinessError('missing_field', 'output grade is required');
      const k = `${g}|${loc}`; const cur = outMap.get(k) ?? { grade: g, locationId: loc, qty: 0 }; cur.qty += posInt(o.qtyG, 'output qtyG'); outMap.set(k, cur);
    }
    const outs = [...outMap.values()]; const loss = posInt(p.lossG ?? 0, 'lossG', true), damaged = posInt(p.damagedG ?? 0, 'damagedG', true), expense = posInt(p.expenseMillimes ?? 0, 'expenseMillimes', true);
    const totalOut = outs.reduce((s, o) => s + o.qty, 0);
    if (totalOut + loss + damaged !== totalIn) throw new BusinessError('mass_balance', `outputs (${totalOut}) + loss (${loss}) + damaged (${damaged}) must equal input (${totalIn}) grams`);
    const lotQty = lots.map((l) => l.qty); const expShare = split(expense, lotQty);
    const perOut = outs.map((o) => split(o.qty, lotQty)); // [output][lot]
    const opId2 = p.id ?? opId; const seq = await nextSeq(tx, a.businessId, 'processing', yearOf(at)); const opNo = docNo('PRC', yearOf(at), seq);
    await tx.query(`INSERT INTO processing_ops (id,business_id,op_no,product_id,input_g,input_cost_millimes,loss_g,damaged_g,expense_millimes,employees,notes,performed_at,user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [opId2, a.businessId, opNo, p.productId, totalIn, inCost, loss, damaged, expense, p.employees ?? null, p.notes ?? null, at, a.userId]);
    for (const l of lots) await tx.query(`INSERT INTO processing_lines (business_id,op_id,side,lot_id,grade,qty_g,cost_millimes) VALUES ($1,$2,'in',$3,$4,$5,$6)`, [a.businessId, opId2, l.lotId, taken.find((t) => t.lotId === l.lotId)!.grade, l.qty, l.cost]);
    const gradeTotals = outs.map(() => ({ qty: 0, cost: 0 })); let lostCost = 0;
    for (const [j, l] of lots.entries()) {
      const qtys = outs.map((_, k) => perOut[k][j]); const pool = l.cost + expShare[j]; const costs = split(pool, qtys);
      if (qtys.reduce((x, y) => x + y, 0) === 0) { lostCost += pool; continue; }
      for (const [k, o] of outs.entries()) {
        if (!qtys[k]) continue;
        await addStock(tx, a, `${opId}:out`, 'PROCESS_OUT', { productId: p.productId, grade: o.grade, lotId: l.lotId, locationId: o.locationId }, { receivedAt: l.receivedAt, deadline: l.deadline }, qtys[k], costs[k], at);
        await tx.query(`INSERT INTO processing_lines (business_id,op_id,side,lot_id,grade,qty_g,cost_millimes,location_id) VALUES ($1,$2,'out',$3,$4,$5,$6,$7)`, [a.businessId, opId2, l.lotId, o.grade, qtys[k], costs[k], o.locationId]);
        gradeTotals[k].qty += qtys[k]; gradeTotals[k].cost += costs[k];
      }
    }
    return { opId: opId2, opNo, inputG: totalIn, inputCostMillimes: inCost, lossG: loss, damagedG: damaged, lostCostMillimes: lostCost,
      outputs: outs.map((o, k) => ({ grade: o.grade, qtyG: gradeTotals[k].qty, costMillimes: gradeTotals[k].cost, costPerKgMillimes: gradeTotals[k].qty ? Math.round((gradeTotals[k].cost * 1000) / gradeTotals[k].qty) : 0 })) };
  } },

  /** Packaging builds a SEPARATE finished-goods balance (per pack format) and keeps lot traceability and full cost. */
  'packaging.run': { perm: 'packaging.write', run: async (tx, a, p, opId, c) => {
    const at = n(p.performedAt ?? c.now()); await mustProduct(tx, a, p.productId);
    const fmt = (await tx.query('SELECT id, name, net_g::float8 net_g FROM pack_formats WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.formatId]))[0];
    if (!fmt) throw new BusinessError('invalid_reference', 'pack format not found');
    const grade = String(p.grade ?? '').trim(); if (!grade) throw new BusinessError('missing_field', 'grade is required');
    const packs = posInt(p.packs, 'packs'); const netG = packs * fmt.net_g;
    const mat = p.materialId ? (await tx.query('SELECT id, unit_cost_millimes::float8 unit FROM packaging_materials WHERE business_id=$1 AND id=$2 AND NOT deleted', [a.businessId, p.materialId]))[0] : null;
    if (p.materialId && !mat) throw new BusinessError('invalid_reference', 'packaging material not found');
    const material = p.materialCostMillimes !== undefined ? posInt(p.materialCostMillimes, 'materialCostMillimes', true) : mat ? Math.round(packs * mat.unit) : 0;
    const labor = posInt(p.laborMillimes ?? 0, 'laborMillimes', true), proc = posInt(p.processingMillimes ?? 0, 'processingMillimes', true);
    const taken = await allocateStock(tx, a, `${opId}:i`, 'PACK_IN', { productId: p.productId, grade, lotId: p.lotId, locationId: p.locationId, packFormat: 'bulk' }, netG, at, p.strategy);
    const lots = byLot(taken); const inCost = lots.reduce((s, l) => s + l.cost, 0); const extra = material + labor + proc; const total = inCost + extra;
    const outLoc = p.outputLocationId ? await mustLocation(tx, a, p.outputLocationId) : lots[0].locationId;
    const extraShare = split(extra, lots.map((l) => l.qty)); const packFormat = `${fmt.net_g}g`;
    const opId2 = p.id ?? opId; const seq = await nextSeq(tx, a.businessId, 'packaging', yearOf(at)); const opNo = docNo('PKG', yearOf(at), seq);
    await tx.query(`INSERT INTO packaging_ops (id,business_id,op_no,product_id,grade,format_id,format_name,pack_g,packs,net_g,material_id,material_cost_millimes,labor_cost_millimes,processing_cost_millimes,input_cost_millimes,total_cost_millimes,performed_at,user_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`, [opId2, a.businessId, opNo, p.productId, grade, fmt.id, fmt.name, fmt.net_g, packs, netG, mat?.id ?? null, material, labor, proc, inCost, total, at, a.userId]);
    for (const [j, l] of lots.entries()) {
      const cost = l.cost + extraShare[j];
      await tx.query(`INSERT INTO packaging_lines (business_id,op_id,side,lot_id,qty_g,cost_millimes) VALUES ($1,$2,'in',$3,$4,$5)`, [a.businessId, opId2, l.lotId, l.qty, l.cost]);
      await addStock(tx, a, `${opId}:o`, 'PACK_OUT', { productId: p.productId, grade, lotId: l.lotId, locationId: outLoc, packFormat }, { receivedAt: l.receivedAt, deadline: l.deadline }, l.qty, cost, at);
      await tx.query(`INSERT INTO packaging_lines (business_id,op_id,side,lot_id,qty_g,cost_millimes,location_id) VALUES ($1,$2,'out',$3,$4,$5,$6)`, [a.businessId, opId2, l.lotId, l.qty, cost, outLoc]);
    }
    return { opId: opId2, opNo, packs, netG, packFormat, inputCostMillimes: inCost, extraCostMillimes: extra, totalCostMillimes: total, costPerKgMillimes: Math.round((total * 1000) / netG), costPerPackMillimes: Math.round(total / packs) };
  } },
};
