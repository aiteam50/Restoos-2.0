import type { DB } from './sqlite';
import { addDaysKey, dayKey, localToIso } from './time';

export type ConsumptionRow = {
  id: number; name: string; unit: string; opening: number; purchased: number; consumed: number;
  wasted: number; staff: number; correction: number; closing: number; expected: number; variancePct: number | null;
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * US-6: per-ingredient daily report built from the stock movement log, so nobody has to audit by hand.
 * Closing = current stock minus every movement after the day; opening = closing minus the day's movements.
 * "Correction" is the difference a physical count found — the variance the PRD's external check uses.
 */
export function dailyConsumptionReport(d: DB, day: string, tz: string): ConsumptionRow[] {
  const start = localToIso(day, 0, 0, tz);
  const end = localToIso(addDaysKey(day, 1), 0, 0, tz);
  const ings = d.prepare('SELECT id, name, unit, stock FROM ingredients ORDER BY name').all() as any[];
  const after = new Map((d.prepare('SELECT ingredient_id, SUM(qty) s FROM stock_movements WHERE created_at >= ? GROUP BY ingredient_id').all(end) as any[]).map((r) => [r.ingredient_id, r.s as number]));
  const within = d.prepare('SELECT ingredient_id, type, SUM(qty) s FROM stock_movements WHERE created_at >= ? AND created_at < ? GROUP BY ingredient_id, type').all(start, end) as any[];
  return ings.map((i) => {
    const t = (type: string) => within.filter((w) => w.ingredient_id === i.id && w.type === type).reduce((a, w) => a + w.s, 0);
    const closing = r3(i.stock - (after.get(i.id) ?? 0));
    const purchased = r3(t('stock_in'));
    const consumed = r3(-t('consumption'));
    const wasted = r3(-(t('wastage') + t('spoilage')));
    const staff = r3(-t('staff_meal'));
    const correction = r3(t('correction'));
    const opening = r3(closing - purchased + consumed + wasted + staff - correction);
    const expected = r3(closing - correction);
    return { id: i.id, name: i.name, unit: i.unit, opening, purchased, consumed, wasted, staff, correction, closing, expected, variancePct: correction !== 0 && expected > 0 ? Math.abs(correction) / expected : null };
  });
}

export function today(tz: string) {
  return dayKey(new Date(), tz);
}
