export type OrderType = 'dine_in' | 'takeaway' | 'delivery';

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export type Bill = {
  subtotal: number;
  discount: number;
  taxable: number;
  tax: number;
  packaging: number;
  total: number;
};

/**
 * Computes an order bill. Discount is a flat amount, clamped to [0, subtotal].
 * Tax is applied after discount. Packaging applies to takeaway and delivery only.
 */
export function computeBill(input: {
  lineTotals: number[];
  discount?: number;
  orderType: OrderType;
  taxPercent: number;
  packagingCharge: number;
}): Bill {
  const subtotal = round2(input.lineTotals.reduce((a, b) => a + b, 0));
  const discount = round2(Math.min(Math.max(input.discount ?? 0, 0), subtotal));
  const taxable = round2(subtotal - discount);
  const tax = round2((taxable * input.taxPercent) / 100);
  const packaging = input.orderType === 'dine_in' || subtotal === 0 ? 0 : round2(input.packagingCharge);
  const total = round2(taxable + tax + packaging);
  return { subtotal, discount, taxable, tax, packaging, total };
}

export function formatMoney(n: number, currency = '₹') {
  return `${currency}${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}
