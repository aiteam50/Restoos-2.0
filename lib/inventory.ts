import { transaction, type DB } from './sqlite';
import { round2 } from './billing';
import { safeConfig, type AppConfig } from './config';
import { afterStockChange } from './purchasing';


export class InventoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InventoryError';
  }
}

export const MOVEMENT_LABEL: Record<string, string> = {
  stock_in: 'Stock in (purchase)', wastage: 'Wastage', staff_meal: 'Staff meal', spoilage: 'Spoilage', correction: 'Count correction',
};
export const MOVEMENT_DISPLAY: Record<string, string> = { ...MOVEMENT_LABEL, consumption: 'Used in orders' };

/**
 * Records a stock movement and updates stock in one transaction.
 * stock_in adds qty; wastage / staff_meal / spoilage remove qty;
 * correction sets stock to the physically counted qty (stores the difference).
 */
export function recordMovement(
  d: DB,
  m: { ingredientId: number; type: string; qty: number; reason?: string; userId?: number | null },
  cfg: AppConfig = safeConfig(),
) {
  if (!(m.type in MOVEMENT_LABEL)) throw new InventoryError('Unknown movement type.');
  if (!(Number.isFinite(m.qty) && m.qty >= 0)) throw new InventoryError('Quantity must be zero or more.');
  if (m.type !== 'correction' && m.qty === 0) throw new InventoryError('Quantity must be more than zero.');
  if (['wastage', 'spoilage', 'correction'].includes(m.type) && !m.reason?.trim()) throw new InventoryError('Add a reason for this adjustment.');
  const tx = transaction(d, () => {
    const ing = d.prepare('SELECT * FROM ingredients WHERE id = ?').get(m.ingredientId) as any;
    if (!ing) throw new InventoryError('Ingredient not found.');
    let delta: number;
    if (m.type === 'stock_in') delta = m.qty;
    else if (m.type === 'correction') delta = m.qty - ing.stock;
    else delta = -m.qty;
    const next = round2(ing.stock + delta);
    if (next < 0) throw new InventoryError(`Only ${ing.stock} ${ing.unit} of ${ing.name} in stock; cannot remove ${m.qty}.`);
    d.prepare('UPDATE ingredients SET stock = ? WHERE id = ?').run(next, ing.id);
    d.prepare('INSERT INTO stock_movements (ingredient_id,type,qty,reason,user_id,created_at) VALUES (?,?,?,?,?,?)')
      .run(ing.id, m.type, round2(delta), m.reason?.trim() ?? '', m.userId ?? null, new Date().toISOString());
    return next;
  });
  const next = tx();
  afterStockChange(d, cfg);
  return next;
}

export function lowStock(d: DB) {
  return d.prepare(
    `SELECT i.*, v.name vendor_name FROM ingredients i LEFT JOIN vendors v ON v.id = i.vendor_id
     WHERE i.stock <= i.reorder_level ORDER BY (i.stock / NULLIF(i.reorder_level,0)) ASC`,
  ).all() as any[];
}
