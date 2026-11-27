import type { DB } from './sqlite';
import { round2 } from './billing';
import { emit } from './events';

/** Ingredient quantities needed for one order line (recipe × qty, plus add-on recipes). */
export function lineRequirements(d: DB, line: { item_id: number; qty: number; addons_json: string }) {
  const need = new Map<number, number>();
  const add = (ing: number, q: number) => need.set(ing, round4((need.get(ing) ?? 0) + q));
  for (const r of d.prepare('SELECT ingredient_id, qty FROM recipes WHERE item_id = ?').all(line.item_id) as any[]) add(r.ingredient_id, r.qty * line.qty);
  const addons = JSON.parse(line.addons_json || '[]') as { id: number }[];
  const ar = d.prepare('SELECT ingredient_id, qty FROM addon_recipes WHERE addon_id = ?');
  for (const a of addons) for (const r of ar.all(a.id) as any[]) add(r.ingredient_id, r.qty * line.qty);
  return need;
}
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Stock promised to accepted orders whose items are not cooked yet. */
export function reservedStock(d: DB) {
  const lines = d.prepare(`SELECT oi.item_id, oi.qty, oi.addons_json FROM order_items oi JOIN orders o ON o.id = oi.order_id
    WHERE o.status IN ('accepted','preparing') AND oi.kitchen_status != 'ready'`).all() as any[];
  const total = new Map<number, number>();
  for (const l of lines) for (const [ing, q] of lineRequirements(d, l)) total.set(ing, round4((total.get(ing) ?? 0) + q));
  return total;
}

/**
 * Deducts the ingredients for one cooked order line. Called when the item is marked Ready.
 * Never lets stock go negative: a shortfall is deducted down to zero and noted, so the gap
 * shows up in the variance checks instead of being hidden.
 */
export function deductForLine(d: DB, orderItemId: number, at = new Date().toISOString()) {
  const line = d.prepare('SELECT * FROM order_items WHERE id = ?').get(orderItemId) as any;
  if (!line) return [];
  const already = d.prepare(`SELECT COUNT(*) c FROM stock_movements WHERE order_item_id = ? AND type = 'consumption'`).get(orderItemId) as any;
  if (already.c > 0) return [];
  const out: { ingredient_id: number; qty: number; short: number }[] = [];
  const getIng = d.prepare('SELECT id, stock, unit FROM ingredients WHERE id = ?');
  const upd = d.prepare('UPDATE ingredients SET stock = ? WHERE id = ?');
  const ins = d.prepare(`INSERT INTO stock_movements (ingredient_id, type, qty, reason, created_at, order_item_id) VALUES (?, 'consumption', ?, ?, ?, ?)`);
  for (const [ingId, need] of lineRequirements(d, line)) {
    const ing = getIng.get(ingId) as any;
    if (!ing) continue;
    const take = Math.min(ing.stock, need);
    const short = round4(need - take);
    upd.run(round4(ing.stock - take), ingId);
    ins.run(ingId, -round4(take), `${line.qty} × ${line.name}, order #${line.order_id}${short > 0 ? ` (short by ${short} ${ing.unit})` : ''}`, at, orderItemId);
    out.push({ ingredient_id: ingId, qty: take, short });
  }
  return out;
}

/**
 * Marks dishes sold out when stock (minus what accepted orders already need) can't make one more portion,
 * and brings back dishes that were switched off automatically once stock returns. Manual sold-out stays.
 */
export function refreshAutoAvailability(d: DB) {
  const reserved = reservedStock(d);
  const stock = new Map((d.prepare('SELECT id, stock FROM ingredients').all() as any[]).map((r) => [r.id, r.stock as number]));
  const recipes = d.prepare('SELECT item_id, ingredient_id, qty FROM recipes').all() as any[];
  const byItem = new Map<number, { ingredient_id: number; qty: number }[]>();
  for (const r of recipes) byItem.set(r.item_id, [...(byItem.get(r.item_id) ?? []), r]);
  const items = d.prepare('SELECT id, available, auto_off FROM menu_items WHERE active = 1').all() as any[];
  const off = d.prepare('UPDATE menu_items SET available = 0, auto_off = 1 WHERE id = ?');
  const on = d.prepare('UPDATE menu_items SET available = 1, auto_off = 0 WHERE id = ?');
  let changed = 0;
  for (const it of items) {
    const rec = byItem.get(it.id);
    if (!rec?.length) continue;
    const canMake = rec.every((r) => (stock.get(r.ingredient_id) ?? 0) - (reserved.get(r.ingredient_id) ?? 0) >= r.qty - 1e-9);
    if (!canMake && it.available) { off.run(it.id); changed++; }
    else if (canMake && !it.available && it.auto_off) { on.run(it.id); changed++; }
  }
  if (changed) emit(['menu']);
  return changed;
}

/** Portions of each dish the current free stock can still make (for the menu screen). */
export function portionsLeft(d: DB) {
  const reserved = reservedStock(d);
  const stock = new Map((d.prepare('SELECT id, stock FROM ingredients').all() as any[]).map((r) => [r.id, r.stock as number]));
  const res = new Map<number, number>();
  for (const r of d.prepare('SELECT item_id, ingredient_id, qty FROM recipes').all() as any[]) {
    const free = Math.max(0, (stock.get(r.ingredient_id) ?? 0) - (reserved.get(r.ingredient_id) ?? 0));
    const n = Math.floor(free / r.qty + 1e-9);
    res.set(r.item_id, Math.min(res.get(r.item_id) ?? Infinity, n));
  }
  return res;
}
