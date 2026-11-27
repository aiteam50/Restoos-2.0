import { describe, it, expect } from 'vitest';
import fs from 'fs';
import { openDb } from '@/lib/db';
import { seed } from '@/lib/seed';
import { parseConfig } from '@/lib/config';
import { dailyConsumptionReport } from '@/lib/reports';
import { addDaysKey, dayKey } from '@/lib/time';
import { runValidation } from '@/lib/validation';
import { syncComparison } from '@/lib/analytics';

const cfg = parseConfig(fs.readFileSync('config.yaml', 'utf8'));
const tz = cfg.restaurant.timezone;

describe('daily consumption report and validation on demo history', () => {
  const d = openDb(':memory:', { autoSeed: false });
  seed(d);
  const today = dayKey(new Date(), tz);

  it("chains days: each day's opening equals the previous day's closing, and nothing is negative", () => {
    for (let back = 1; back <= 10; back++) {
      const day = addDaysKey(today, -back);
      const prev = new Map(dailyConsumptionReport(d, addDaysKey(day, -1), tz).map((r) => [r.id, r]));
      for (const r of dailyConsumptionReport(d, day, tz)) {
        expect(r.opening).toBeCloseTo(prev.get(r.id)!.closing, 2);
        expect(r.opening).toBeGreaterThanOrEqual(-1e-6);
        expect(r.closing).toBeGreaterThanOrEqual(-1e-6);
      }
    }
  });
  it('today closes at the current stock', () => {
    const rows = dailyConsumptionReport(d, today, tz);
    const chicken = rows.find((r) => r.name === 'Chicken')!;
    expect(chicken.closing).toBeCloseTo((d.prepare(`SELECT stock FROM ingredients WHERE name='Chicken'`).get() as any).stock, 3);
  });
  it('runs every PRD check and the internal consistency check passes', () => {
    const checks = runValidation(d, cfg, 7);
    expect(checks.length).toBe(7);
    expect(checks.find((c) => c.name === 'Data is consistent')!.pass).toBe(true);
    expect(checks.find((c) => c.name === 'Lost orders')!.pass).toBe(true);
  });
  it('compares synced and unsynced orders from the data', () => {
    const c = syncComparison(d, cfg, 28);
    expect(c.synced.n).toBeGreaterThan(50);
    expect(c.notSynced.n).toBeGreaterThan(50);
  });
});
