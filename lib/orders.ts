import { transaction, type DB } from './sqlite';
import crypto from 'crypto';
import { computeBill, round2, type OrderType } from './billing';
import { safeConfig, type AppConfig } from './config';
import { emit } from './events';
import { fireOrder } from './kitchen';
import { deductForLine, refreshAutoAvailability } from './stock';
import { afterStockChange } from './purchasing';


import { STATUS_LABEL, type OrderStatus } from './status';
export { STATUS_LABEL, ACTIVE_STATUSES, KITCHEN_STATUSES, type OrderStatus } from './status';

export class OrderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OrderError';
  }
}

export type OrderAction = 'accept' | 'reject' | 'cancel' | 'complete' | 'pickup' | 'deliver';

/** Pure state machine: returns the next status or throws OrderError. */
export function nextStatus(
  current: OrderStatus,
  action: OrderAction,
  ctx: { type: OrderType; hasRider?: boolean },
): OrderStatus {
  switch (action) {
    case 'accept':
      if (current === 'new') return 'accepted';
      break;
    case 'reject':
      if (current === 'new') return 'rejected';
      break;
    case 'cancel':
      if (['accepted', 'preparing', 'ready'].includes(current)) return 'cancelled';
      break;
    case 'complete':
      if (current === 'ready' && ctx.type !== 'delivery') return 'completed';
      if (current === 'ready') throw new OrderError('Delivery orders are completed by the rider (Picked up → Delivered).');
      break;
    case 'pickup':
      if (ctx.type !== 'delivery') throw new OrderError('Only delivery orders can be picked up by a rider.');
      if (!ctx.hasRider) throw new OrderError('Assign a rider before pickup.');
      if (current === 'ready') return 'out_for_delivery';
      if (current === 'accepted' || current === 'preparing') throw new OrderError('Food is not ready yet.');
      break;
    case 'deliver':
      if (current === 'out_for_delivery') return 'delivered';
      break;
  }
  throw new OrderError(`Cannot ${action} an order that is ${STATUS_LABEL[current] ?? current}.`);
}

export type OrderInput = {
  type: OrderType;
  source: 'online' | 'pos' | 'phone';
  customer_name: string;
  phone: string;
  address?: string;
  table_no?: string;
  notes?: string;
  items: { item_id: number; qty: number; addon_ids?: number[] }[];
};

export type Settings = { taxPercent: number; packagingCharge: number; maxQty: number; cfg?: AppConfig };

const now = () => new Date().toISOString();

type PricedLine = {
  item_id: number; name: string; unit_price: number; qty: number;
  addons: { id: number; name: string; price: number }[];
  addons_total: number; line_total: number; station: string; prep_time_min: number;
};

/** Validates an order against the live menu and prices it from the database (never from the client). */
export function priceOrder(d: DB, input: OrderInput, s: Settings): PricedLine[] {
  if (!['dine_in', 'takeaway', 'delivery'].includes(input.type)) throw new OrderError('Unknown order type.');
  if (!input.items?.length) throw new OrderError('The order has no items.');
  if (input.source === 'online' && !input.customer_name?.trim()) throw new OrderError('Please enter your name.');
  if (input.type === 'delivery') {
    if (!input.address?.trim()) throw new OrderError('A delivery address is required.');
    if (!/^\+?\d[\d\s-]{8,14}$/.test(input.phone?.trim() ?? '')) throw new OrderError('A valid phone number is required for delivery.');
  }

  const getItem = d.prepare('SELECT * FROM menu_items WHERE id = ? AND active = 1');
  const getGroups = d.prepare('SELECT g.* FROM addon_groups g JOIN item_addon_groups ig ON ig.group_id = g.id WHERE ig.item_id = ?');
  const getAddon = d.prepare('SELECT * FROM addons WHERE id = ?');

  return input.items.map((line) => {
    const item = getItem.get(line.item_id) as any;
    if (!item) throw new OrderError(`Menu item ${line.item_id} does not exist.`);
    if (!item.available) throw new OrderError(`${item.name} is not available right now.`);
    const qty = Math.floor(Number(line.qty));
    if (!(qty >= 1 && qty <= s.maxQty)) throw new OrderError(`Quantity for ${item.name} must be between 1 and ${s.maxQty}.`);

    const groups = getGroups.all(item.id) as any[];
    const allowed = new Map(groups.map((g) => [g.id, g]));
    const perGroup = new Map<number, number>();
    const addons = (line.addon_ids ?? []).map((aid) => {
      const a = getAddon.get(aid) as any;
      if (!a || !allowed.has(a.group_id)) throw new OrderError(`Add-on ${aid} is not offered with ${item.name}.`);
      if (!a.available) throw new OrderError(`${a.name} is not available right now.`);
      const c = (perGroup.get(a.group_id) ?? 0) + 1;
      perGroup.set(a.group_id, c);
      const g = allowed.get(a.group_id);
      if (c > g.max_select) throw new OrderError(`Choose at most ${g.max_select} from "${g.name}".`);
      return { id: a.id as number, name: a.name as string, price: a.price as number };
    });
    if (new Set(line.addon_ids ?? []).size !== (line.addon_ids ?? []).length) throw new OrderError('Duplicate add-on selected.');
    const addons_total = round2(addons.reduce((t, a) => t + a.price, 0));
    return {
      item_id: item.id, name: item.name, unit_price: item.price, qty, addons, addons_total,
      line_total: round2((item.price + addons_total) * qty), station: item.station, prep_time_min: item.prep_time_min,
    };
  });
}

/** Creates an order in one transaction. Staff (POS / phone) orders are accepted straight away. */
export function createOrder(d: DB, input: OrderInput, s: Settings): { id: number; code: string } {
  const lines = priceOrder(d, input, s);
  const bill = computeBill({
    lineTotals: lines.map((l) => l.line_total), orderType: input.type,
    taxPercent: s.taxPercent, packagingCharge: s.packagingCharge,
  });
  const ts = now();
  const status: OrderStatus = input.source === 'online' ? 'new' : 'accepted';
  const code = crypto.randomBytes(4).toString('hex');
  const tx = transaction(d, () => {
    const r = d.prepare(
      `INSERT INTO orders (code,type,source,customer_name,phone,address,table_no,notes,status,subtotal,discount,tax,packaging,total,created_at,accepted_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      code, input.type, input.source, input.customer_name?.trim() ?? '', input.phone?.trim() ?? '',
      input.type === 'delivery' ? input.address?.trim() ?? '' : '', input.table_no?.trim() ?? '', input.notes?.trim() ?? '',
      status, bill.subtotal, 0, bill.tax, bill.packaging, bill.total, ts, status === 'accepted' ? ts : null,
    );
    const orderId = Number(r.lastInsertRowid);
    const ins = d.prepare(
      `INSERT INTO order_items (order_id,item_id,name,unit_price,qty,addons_json,addons_total,line_total,station,prep_time_min)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const l of lines) {
      ins.run(orderId, l.item_id, l.name, l.unit_price, l.qty, JSON.stringify(l.addons), l.addons_total, l.line_total, l.station, l.prep_time_min);
    }
    return orderId;
  });
  const id = tx();
  if (status === 'accepted') afterAccept(d, id, s.cfg ?? safeConfig());
  else emit(['orders'], 'new_order');
  return { id, code };
}

/**
 * Everything that happens when an order is accepted (Level 2):
 * plan KOT fire times, reserve stock (switch off dishes that can no longer be made),
 * and auto-assign a rider to delivery orders.
 */
export function afterAccept(d: DB, orderId: number, cfg: AppConfig) {
  fireOrder(d, orderId, cfg.kitchen);
  const o = getOrder(d, orderId);
  if (o.type === 'delivery' && !o.rider_id && cfg.delivery.auto_assign_rider) {
    const rider = pickRider(d);
    if (rider) assignRider(d, orderId, rider);
  }
  refreshAutoAvailability(d);
  emit(['orders', 'kitchen', 'delivery', 'tracking'], 'new_kot');
}

/** The free rider who has been idle the longest (never-used riders first). */
export function pickRider(d: DB): number | null {
  const r = d.prepare(`SELECT r.id, (SELECT MAX(COALESCE(o.delivered_at, o.picked_at)) FROM orders o WHERE o.rider_id = r.id) last
    FROM riders r WHERE r.status = 'free' ORDER BY last IS NOT NULL, last ASC, r.id LIMIT 1`).get() as any;
  return r?.id ?? null;
}

/** F-15: accept online orders automatically while the kitchen is not busy. */
export function autoAccept(d: DB, orderId: number, cfg: AppConfig = safeConfig()) {
  if (!cfg.automation.auto_accept_online) return false;
  const o = getOrder(d, orderId);
  if (o.status !== 'new' || o.source !== 'online') return false;
  const open = d.prepare(`SELECT COUNT(*) c FROM orders WHERE status IN ('accepted','preparing')`).get() as any;
  if (open.c >= cfg.automation.auto_accept_max_open_orders) return false;
  applyAction(d, orderId, 'accept', {}, cfg);
  d.prepare('UPDATE orders SET auto_accepted = 1 WHERE id = ?').run(orderId);
  return true;
}

export function getOrder(d: DB, id: number) {
  const o = d.prepare('SELECT * FROM orders WHERE id = ?').get(id) as any;
  if (!o) throw new OrderError(`Order #${id} not found.`);
  return o;
}

function stamp(status: OrderStatus): string | null {
  return ({ accepted: 'accepted_at', rejected: 'rejected_at', completed: 'completed_at', out_for_delivery: 'picked_at', delivered: 'delivered_at' } as Record<string, string>)[status] ?? null;
}

/** Applies an order-level action through the state machine and records its timestamp. */
export function applyAction(d: DB, id: number, action: OrderAction, opts: { reason?: string } = {}, cfg: AppConfig = safeConfig()) {
  const tx = transaction(d, () => {
    const o = getOrder(d, id);
    const next = nextStatus(o.status, action, { type: o.type, hasRider: !!o.rider_id });
    if (action === 'reject' && !opts.reason?.trim()) throw new OrderError('Give a reason for rejecting the order.');
    const col = stamp(next);
    d.prepare(`UPDATE orders SET status = ?${col ? `, ${col} = ?` : ''}${action === 'reject' ? ', reject_reason = ?' : ''} WHERE id = ?`)
      .run(...([next, ...(col ? [now()] : []), ...(action === 'reject' ? [opts.reason!.trim()] : []), id] as any[]));
    if ((next === 'delivered' || next === 'cancelled') && o.rider_id) releaseRiderIfIdle(d, o.rider_id);
    return next;
  });
  const next = tx();
  if (next === 'accepted') afterAccept(d, id, cfg);
  else {
    if (next === 'cancelled') refreshAutoAvailability(d);
    emit(['orders', 'kitchen', 'delivery', 'tracking']);
  }
  return next;
}

function releaseRiderIfIdle(d: DB, riderId: number) {
  const active = d.prepare(`SELECT COUNT(*) c FROM orders WHERE rider_id = ? AND status IN ('accepted','preparing','ready','out_for_delivery')`).get(riderId) as any;
  if (active.c === 0) d.prepare(`UPDATE riders SET status = 'free' WHERE id = ? AND status = 'busy'`).run(riderId);
}

/** Kitchen: move one KOT line queued → preparing → ready, and roll the order status up. */
export function setItemStatus(d: DB, itemId: number, status: 'preparing' | 'ready', cfg: AppConfig = safeConfig(), at?: string) {
  const tx = transaction(d, () => {
    const it = d.prepare('SELECT * FROM order_items WHERE id = ?').get(itemId) as any;
    if (!it) throw new OrderError('Kitchen item not found.');
    const o = getOrder(d, it.order_id);
    if (!['accepted', 'preparing'].includes(o.status)) throw new OrderError(`Order #${o.id} is ${STATUS_LABEL[o.status as OrderStatus]}, not in the kitchen.`);
    const ts = at ?? now();
    if (status === 'preparing') {
      if (it.kitchen_status !== 'queued') throw new OrderError(`${it.name} is already ${it.kitchen_status}.`);
      d.prepare(`UPDATE order_items SET kitchen_status = 'preparing', started_at = ?, fire_at = MIN(COALESCE(fire_at, ?), ?) WHERE id = ?`).run(ts, ts, ts, itemId);
    } else {
      if (it.kitchen_status === 'ready') throw new OrderError(`${it.name} is already ready.`);
      d.prepare(`UPDATE order_items SET kitchen_status = 'ready', started_at = COALESCE(started_at, ?), ready_at = ? WHERE id = ?`).run(ts, ts, itemId);
      deductForLine(d, itemId, ts);
    }
    const rows = d.prepare('SELECT kitchen_status FROM order_items WHERE order_id = ?').all(o.id) as any[];
    if (rows.every((r) => r.kitchen_status === 'ready')) {
      d.prepare(`UPDATE orders SET status = 'ready', ready_at = ? WHERE id = ?`).run(ts, o.id);
    } else if (o.status === 'accepted') {
      d.prepare(`UPDATE orders SET status = 'preparing' WHERE id = ?`).run(o.id);
    }
  });
  tx();
  if (status === 'ready') afterStockChange(d, cfg);
  emit(['kitchen', 'orders', 'tracking', 'delivery']);
}

/** Re-computes the bill with a discount. Not allowed once paid. */
export function applyDiscount(d: DB, id: number, discount: number, s: Settings) {
  const o = getOrder(d, id);
  if (o.paid) throw new OrderError('This bill is already paid.');
  if (!(discount >= 0)) throw new OrderError('Discount must be zero or more.');
  const lines = d.prepare('SELECT line_total FROM order_items WHERE order_id = ?').all(id) as any[];
  const b = computeBill({ lineTotals: lines.map((l) => l.line_total), discount, orderType: o.type, taxPercent: s.taxPercent, packagingCharge: s.packagingCharge });
  d.prepare('UPDATE orders SET subtotal=?, discount=?, tax=?, packaging=?, total=? WHERE id=?').run(b.subtotal, b.discount, b.tax, b.packaging, b.total, id);
  return b;
}

export function markPaid(d: DB, id: number, method: string) {
  if (!['cash', 'upi', 'card'].includes(method)) throw new OrderError('Choose Cash, UPI or Card.');
  const o = getOrder(d, id);
  if (o.paid) throw new OrderError('This bill is already paid.');
  if (['rejected', 'cancelled'].includes(o.status)) throw new OrderError('A rejected or cancelled order cannot be paid.');
  d.prepare('UPDATE orders SET paid = 1, payment_method = ?, paid_at = ? WHERE id = ?').run(method, now(), id);
  emit(['orders']);
}

export function assignRider(d: DB, orderId: number, riderId: number) {
  const tx = transaction(d, () => {
    const o = getOrder(d, orderId);
    if (o.type !== 'delivery') throw new OrderError('Only delivery orders get a rider.');
    if (!['accepted', 'preparing', 'ready'].includes(o.status)) throw new OrderError(`Order #${o.id} is ${STATUS_LABEL[o.status as OrderStatus]}; riders can be assigned before pickup only.`);
    const r = d.prepare('SELECT * FROM riders WHERE id = ?').get(riderId) as any;
    if (!r) throw new OrderError('Rider not found.');
    if (r.status === 'off') throw new OrderError(`${r.name} is off duty.`);
    const prev = o.rider_id;
    d.prepare('UPDATE orders SET rider_id = ? WHERE id = ?').run(riderId, orderId);
    d.prepare(`UPDATE riders SET status = 'busy' WHERE id = ?`).run(riderId);
    if (prev && prev !== riderId) releaseRiderIfIdle(d, prev);
  });
  tx();
  emit(['delivery', 'orders', 'tracking']);
}

export function orderItems(d: DB, orderId: number) {
  return (d.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId) as any[]).map((r) => ({
    ...r,
    addons: JSON.parse(r.addons_json) as { id: number; name: string; price: number }[],
  }));
}
