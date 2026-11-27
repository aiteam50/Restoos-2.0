import { describe, it, expect } from 'vitest';
import { computeBill } from '@/lib/billing';

const base = { taxPercent: 5, packagingCharge: 20 };

describe('computeBill', () => {
  it('adds tax and no packaging for dine-in', () => {
    expect(computeBill({ ...base, lineTotals: [320, 160], orderType: 'dine_in' }))
      .toEqual({ subtotal: 480, discount: 0, taxable: 480, tax: 24, packaging: 0, total: 504 });
  });
  it('adds packaging for takeaway and delivery', () => {
    expect(computeBill({ ...base, lineTotals: [100], orderType: 'delivery' }).total).toBe(125);
    expect(computeBill({ ...base, lineTotals: [100], orderType: 'takeaway' }).packaging).toBe(20);
  });
  it('applies tax after discount and clamps discount to the subtotal', () => {
    const b = computeBill({ ...base, lineTotals: [200], discount: 50, orderType: 'dine_in' });
    expect(b.taxable).toBe(150);
    expect(b.tax).toBe(7.5);
    expect(computeBill({ ...base, lineTotals: [200], discount: 999, orderType: 'dine_in' }).total).toBe(0);
    expect(computeBill({ ...base, lineTotals: [200], discount: -10, orderType: 'dine_in' }).discount).toBe(0);
  });
  it('rounds to paise', () => {
    expect(computeBill({ ...base, taxPercent: 18, lineTotals: [33.33], orderType: 'dine_in' }).tax).toBe(6);
  });
});
