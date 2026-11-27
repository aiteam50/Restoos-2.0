import { describe, it, expect, beforeEach } from 'vitest';
import type { DB } from '@/lib/sqlite';
import { openDb } from '@/lib/db';
import { seed } from '@/lib/seed';
import {
  applyAction, applyDiscount, assignRider, createOrder, getOrder, markPaid, nextStatus, setItemStatus, OrderError,
} from '@/lib/orders';

const s = { taxPercent: 5, packagingCharge: 20, maxQty: 50 };
let d: DB;
const item = (name: string) => (d.prepare('SELECT id FROM menu_items WHERE name = ?').get(name) as any).id;
const addon = (name: string) => (d.prepare('SELECT id FROM addons WHERE name = ?').get(name) as any).id;
const delivery = () => ({
  type: 'delivery' as const, source: 'online' as const, customer_name: 'Test', phone: '9876543210', address: '1 Test Road',
  items: [{ item_id: item('Chicken Dum Biryani'), qty: 1, addon_ids: [addon('Extra raita')] }, { item_id: item('Chocolate Milkshake'), qty: 2 }],
});

beforeEach(() => {
  d = openDb(':memory:', { autoSeed: false });
  seed(d, { withOrders: false });
});

describe('order state machine', () => {
  it('allows only valid transitions', () => {
    expect(nextStatus('new', 'accept', { type: 'dine_in' })).toBe('accepted');
    expect(() => nextStatus('delivered', 'accept', { type: 'delivery' })).toThrow(OrderError);
    expect(() => nextStatus('ready', 'pickup', { type: 'delivery', hasRider: false })).toThrow(/Assign a rider/);
    expect(() => nextStatus('preparing', 'pickup', { type: 'delivery', hasRider: true })).toThrow(/not ready/);
    expect(() => nextStatus('ready', 'complete', { type: 'delivery' })).toThrow(/rider/);
  });
});

describe('createOrder', () => {
  it('prices from the database, not the client, and starts online orders as New', () => {
    const { id } = createOrder(d, delivery(), s);
    const o = getOrder(d, id);
    // 320 + 30 raita + 2 × 160 = 670; tax 33.5; packaging 20
    expect(o.subtotal).toBe(670);
    expect(o.total).toBe(723.5);
    expect(o.status).toBe('new');
  });
  it('auto-accepts staff (POS) orders', () => {
    const { id } = createOrder(d, { ...delivery(), source: 'pos' }, s);
    expect(getOrder(d, id).status).toBe('accepted');
  });
  it('refuses unavailable items, bad add-ons and missing delivery details', () => {
    expect(() => createOrder(d, { ...delivery(), items: [{ item_id: item('Rasmalai'), qty: 1 }] }, s)).toThrow(/not available/);
    expect(() => createOrder(d, { ...delivery(), items: [{ item_id: item('Butter Naan'), qty: 1, addon_ids: [addon('Extra raita')] }] }, s)).toThrow(/not offered/);
    expect(() => createOrder(d, { ...delivery(), items: [{ item_id: item('Veg Biryani'), qty: 1, addon_ids: [addon('Mild'), addon('Spicy')] }] }, s)).toThrow(/at most 1/);
    expect(() => createOrder(d, { ...delivery(), address: '' }, s)).toThrow(/address/);
    expect(() => createOrder(d, { ...delivery(), items: [{ item_id: item('Veg Biryani'), qty: 0 }] }, s)).toThrow(/Quantity/);
  });
});

describe('full delivery flow', () => {
  it('goes New → Accepted → Preparing → Ready → Out for delivery → Delivered and frees the rider', () => {
    const { id } = createOrder(d, delivery(), s);
    applyAction(d, id, 'accept');
    const rider = (d.prepare(`SELECT id FROM riders WHERE name='Ravi'`).get() as any).id;
    assignRider(d, id, rider);
    expect((d.prepare('SELECT status FROM riders WHERE id=?').get(rider) as any).status).toBe('busy');
    const lines = d.prepare('SELECT id FROM order_items WHERE order_id=?').all(id) as any[];
    setItemStatus(d, lines[0].id, 'preparing');
    expect(getOrder(d, id).status).toBe('preparing');
    expect(() => applyAction(d, id, 'pickup')).toThrow(/not ready/);
    for (const l of lines) setItemStatus(d, l.id, 'ready');
    expect(getOrder(d, id).status).toBe('ready');
    applyAction(d, id, 'pickup');
    applyAction(d, id, 'deliver');
    const o = getOrder(d, id);
    expect(o.status).toBe('delivered');
    expect(o.accepted_at && o.ready_at && o.picked_at && o.delivered_at).toBeTruthy();
    expect((d.prepare('SELECT status FROM riders WHERE id=?').get(rider) as any).status).toBe('free');
  });
  it('requires a reason to reject', () => {
    const { id } = createOrder(d, delivery(), s);
    expect(() => applyAction(d, id, 'reject')).toThrow(/reason/);
    applyAction(d, id, 'reject', { reason: 'Kitchen closing' });
    expect(getOrder(d, id).reject_reason).toBe('Kitchen closing');
  });
});

describe('billing on an order', () => {
  it('applies a discount then locks the bill once paid', () => {
    const { id } = createOrder(d, { ...delivery(), type: 'dine_in', source: 'pos' }, s);
    applyDiscount(d, id, 70, s);
    expect(getOrder(d, id).total).toBe(630); // 600 + 5% tax, no packaging
    markPaid(d, id, 'upi');
    expect(() => applyDiscount(d, id, 10, s)).toThrow(/already paid/);
    expect(() => markPaid(d, id, 'cash')).toThrow(/already paid/);
  });
});
