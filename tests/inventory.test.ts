import { describe, it, expect, beforeEach } from 'vitest';
import type { DB } from '@/lib/sqlite';
import { openDb } from '@/lib/db';
import { seed } from '@/lib/seed';
import { recordMovement, lowStock } from '@/lib/inventory';

let d: DB;
const ing = (name: string) => d.prepare('SELECT * FROM ingredients WHERE name = ?').get(name) as any;
beforeEach(() => { d = openDb(':memory:', { autoSeed: false }); seed(d, { withOrders: false }); });

describe('stock movements', () => {
  it('adds stock in and removes wastage, logging each movement', () => {
    const id = ing('Chicken').id;
    recordMovement(d, { ingredientId: id, type: 'stock_in', qty: 10 });
    recordMovement(d, { ingredientId: id, type: 'wastage', qty: 0.5, reason: 'Spoiled tray' });
    expect(ing('Chicken').stock).toBe(15.5);
    expect((d.prepare('SELECT COUNT(*) c FROM stock_movements WHERE ingredient_id=?').get(id) as any).c).toBe(2);
  });
  it('never lets stock go negative and requires a reason for wastage', () => {
    const id = ing('Saffron').id;
    expect(() => recordMovement(d, { ingredientId: id, type: 'staff_meal', qty: 100 })).toThrow(/cannot remove/);
    expect(() => recordMovement(d, { ingredientId: id, type: 'wastage', qty: 1 })).toThrow(/reason/);
  });
  it('sets stock to the counted amount on correction', () => {
    const id = ing('Onion').id;
    recordMovement(d, { ingredientId: id, type: 'correction', qty: 16.2, reason: 'Night count' });
    expect(ing('Onion').stock).toBe(16.2);
  });
  it('lists items at or below reorder level', () => {
    const names = lowStock(d).map((x) => x.name);
    expect(names).toContain('Chicken');
    expect(names).not.toContain('Basmati rice');
  });
});
