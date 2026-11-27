import type { DB } from './sqlite';
import { transaction } from './sqlite';
import type { AppConfig } from './config';
import { computeBill, round2 } from './billing';
import { lineRequirements } from './stock';
import { addDaysKey, dayKey, localToIso } from './time';
import { templateMessage, poForMessage } from './purchasing';

/** Recipes per portion, in each ingredient's own unit. */
export const DEMO_RECIPES: Record<string, [string, number][]> = {
  'Paneer Tikka': [['Paneer', 0.2], ['Curd', 0.05], ['Ginger-garlic paste', 0.01], ['Cooking oil', 0.02], ['Onion', 0.05]],
  'Chicken 65': [['Chicken', 0.25], ['Cooking oil', 0.08], ['Ginger-garlic paste', 0.015], ['Maida (flour)', 0.02], ['Curd', 0.03], ['Eggs', 1]],
  'Veg Spring Rolls': [['Maida (flour)', 0.08], ['Onion', 0.05], ['Cooking oil', 0.08]],
  'Chicken Dum Biryani': [['Basmati rice', 0.18], ['Chicken', 0.25], ['Onion', 0.1], ['Curd', 0.06], ['Ghee', 0.02], ['Ginger-garlic paste', 0.015], ['Saffron', 0.05], ['Cooking oil', 0.02]],
  'Veg Biryani': [['Basmati rice', 0.18], ['Onion', 0.1], ['Curd', 0.05], ['Ghee', 0.02], ['Saffron', 0.05], ['Tomato', 0.05]],
  'Mutton Biryani': [['Basmati rice', 0.18], ['Mutton', 0.25], ['Onion', 0.1], ['Curd', 0.06], ['Ghee', 0.025], ['Ginger-garlic paste', 0.015], ['Saffron', 0.05]],
  'Jeera Rice': [['Basmati rice', 0.15], ['Ghee', 0.01]],
  'Butter Chicken': [['Chicken', 0.22], ['Butter', 0.04], ['Tomato', 0.15], ['Fresh cream', 0.05], ['Ginger-garlic paste', 0.01]],
  'Paneer Butter Masala': [['Paneer', 0.2], ['Butter', 0.04], ['Tomato', 0.15], ['Fresh cream', 0.05]],
  'Dal Makhani': [['Black urad dal', 0.08], ['Butter', 0.03], ['Fresh cream', 0.04], ['Tomato', 0.05]],
  'Butter Naan': [['Maida (flour)', 0.09], ['Butter', 0.01], ['Curd', 0.01]],
  'Garlic Naan': [['Maida (flour)', 0.09], ['Butter', 0.01], ['Ginger-garlic paste', 0.005]],
  'Chocolate Milkshake': [['Milk', 0.3], ['Cocoa powder', 0.02]],
  'Mango Lassi': [['Curd', 0.2], ['Mango pulp', 0.1]],
  'Fresh Lime Soda': [['Lemons', 1]],
  'Gulab Jamun': [['Milk', 0.1], ['Ghee', 0.02], ['Maida (flour)', 0.02]],
  'Rasmalai': [['Milk', 0.25]],
};
export const DEMO_ADDON_RECIPES: Record<string, [string, number][]> = {
  'Extra raita': [['Curd', 0.08]],
  'Extra salan': [['Onion', 0.03], ['Cooking oil', 0.01]],
  'Boiled egg': [['Eggs', 1]],
  'Scoop of ice cream': [['Fresh cream', 0.06]],
  'Chocolate chips': [['Cocoa powder', 0.01]],
  'Extra butter': [['Butter', 0.01]],
  'Cheese': [['Cheese', 0.03]],
};

/** Adds recipes for the demo menu (by dish name). Skips dishes and ingredients that don't exist. */
export function seedRecipes(d: DB) {
  const ing = new Map((d.prepare('SELECT id, name FROM ingredients').all() as any[]).map((r) => [r.name as string, r.id as number]));
  const item = new Map((d.prepare('SELECT id, name FROM menu_items').all() as any[]).map((r) => [r.name as string, r.id as number]));
  const addon = new Map((d.prepare('SELECT id, name FROM addons').all() as any[]).map((r) => [r.name as string, r.id as number]));
  const ri = d.prepare('INSERT OR REPLACE INTO recipes (item_id, ingredient_id, qty) VALUES (?,?,?)');
  const ra = d.prepare('INSERT OR REPLACE INTO addon_recipes (addon_id, ingredient_id, qty) VALUES (?,?,?)');
  let n = 0;
  transaction(d, () => {
    for (const [dish, rows] of Object.entries(DEMO_RECIPES)) for (const [i, q] of rows) if (item.has(dish) && ing.has(i)) { ri.run(item.get(dish)!, ing.get(i)!, q); n++; }
    for (const [a, rows] of Object.entries(DEMO_ADDON_RECIPES)) for (const [i, q] of rows) if (addon.has(a) && ing.has(i)) { ra.run(addon.get(a)!, ing.get(i)!, q); n++; }
  })();
  return n;
}

/** Deterministic random numbers so every reset produces the same demo history. */
function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const POPULARITY: Record<string, number> = {
  'Chicken Dum Biryani': 18, 'Butter Naan': 15, 'Butter Chicken': 12, 'Garlic Naan': 10, 'Paneer Butter Masala': 9, 'Dal Makhani': 8,
  'Chicken 65': 8, 'Veg Biryani': 7, 'Paneer Tikka': 7, 'Chocolate Milkshake': 7, 'Mango Lassi': 7, 'Fresh Lime Soda': 6,
  'Mutton Biryani': 5, 'Jeera Rice': 5, 'Gulab Jamun': 5, 'Veg Spring Rolls': 4, 'Rasmalai': 3,
};
/** How long each dish really takes vs the menu's stated prep time (the kitchen learns this). */
const TRUE_PREP_FACTOR: Record<string, number> = {
  'Chicken Dum Biryani': 1.17, 'Mutton Biryani': 1.15, 'Butter Naan': 0.8, 'Garlic Naan': 0.85, 'Chocolate Milkshake': 0.9, 'Paneer Tikka': 1.08,
};
const NAMES = ['Aarav', 'Diya', 'Rohan', 'Ananya', 'Vikram', 'Isha', 'Karthik', 'Meghana', 'Siddharth', 'Pooja', 'Nikhil', 'Sana', 'Arjun', 'Lakshmi', 'Rahul', 'Fatima', 'Varun', 'Neha', 'Joseph', 'Divya'];
const AREAS = ['Indiranagar', 'Koramangala 5th Block', 'HSR Layout', 'Domlur', 'Ulsoor', 'Richmond Town', 'Shivajinagar', 'Frazer Town', 'Jayanagar 4th Block', 'Ashok Nagar'];

/**
 * Generates simulated history for the demo (orders, cooking times, ingredient use, deliveries from vendors,
 * weekly stock counts). Everything is flagged is_demo = 1 so screens can label it. Synchronised KOT firing
 * is off for the older half of the period and on for the recent half.
 */
export function seedHistory(d: DB, cfg: AppConfig, opts: { days?: number; now?: Date } = {}) {
  const days = opts.days ?? 28;
  const now = opts.now ?? new Date();
  const tz = cfg.restaurant.timezone;
  const today = dayKey(now, tz);
  const rnd = mulberry32(20261124);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const between = (a: number, b: number) => a + rnd() * (b - a);
  const gauss = () => (rnd() + rnd() + rnd() + rnd() - 2) / 0.58; // ~N(0,1)

  const items = (d.prepare('SELECT * FROM menu_items WHERE active = 1').all() as any[]).filter((i) => POPULARITY[i.name]);
  const weights = items.map((i) => POPULARITY[i.name]);
  const wsum = weights.reduce((a, b) => a + b, 0);
  const pickItem = () => { let r = rnd() * wsum; for (let k = 0; k < items.length; k++) { r -= weights[k]; if (r <= 0) return items[k]; } return items[0]; };
  const addonsByItem = new Map<number, any[]>();
  for (const a of d.prepare('SELECT a.*, ig.item_id FROM addons a JOIN item_addon_groups ig ON ig.group_id = a.group_id').all() as any[]) addonsByItem.set(a.item_id, [...(addonsByItem.get(a.item_id) ?? []), a]);
  const riders = (d.prepare('SELECT id FROM riders').all() as any[]).map((r) => r.id as number);
  const iso = (ms: number) => new Date(ms).toISOString();
  const minute = 60000;

  const insOrder = d.prepare(`INSERT INTO orders (code,type,source,customer_name,phone,address,table_no,notes,status,reject_reason,subtotal,discount,tax,packaging,total,payment_method,paid,rider_id,created_at,accepted_at,ready_at,picked_at,delivered_at,completed_at,rejected_at,paid_at,is_demo,sync_firing)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`);
  const insItem = d.prepare(`INSERT INTO order_items (order_id,item_id,name,unit_price,qty,addons_json,addons_total,line_total,station,prep_time_min,kitchen_status,started_at,ready_at,fire_at,planned_prep_min)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insMove = d.prepare(`INSERT INTO stock_movements (ingredient_id, type, qty, reason, created_at, order_item_id, po_id) VALUES (?,?,?,?,?,?,?)`);

  const consumption = new Map<number, Map<string, number>>(); // ingredient -> day -> qty
  let orderCount = 0;

  transaction(d, () => {
    for (let back = days; back >= 1; back--) {
      const day = addDaysKey(today, -back);
      const dow = new Date(day + 'T12:00:00Z').getUTCDay();
      const weekend = dow === 0 || dow === 5 || dow === 6;
      const progress = (days - back) / days; // 0 → 1 over the period
      const n = Math.round((weekend ? between(33, 40) : between(23, 29)) * (0.92 + 0.16 * progress));
      const synced = back <= Math.floor(days / 2) && cfg.kitchen.sync_firing;
      for (let k = 0; k < n; k++) {
        const lunch = rnd() < 0.4;
        const created = new Date(localToIso(day, lunch ? 12 : 19, 0, tz)).getTime() + between(0, lunch ? 180 : 240) * minute;
        const r = rnd();
        const type = r < 0.45 ? 'delivery' : r < 0.65 ? 'takeaway' : 'dine_in';
        const online = type !== 'dine_in' && rnd() < 0.3 + 0.3 * progress;
        const source = online ? 'online' : type === 'dine_in' ? 'pos' : 'phone';
        const name = pick(NAMES);
        const nLines = 1 + Math.floor(rnd() * 3.2);
        const chosen = new Map<number, any>();
        for (let j = 0; j < nLines; j++) { const it = pickItem(); if (!chosen.has(it.id)) chosen.set(it.id, it); }
        const lines = [...chosen.values()].map((it) => {
          const bread = it.name.includes('Naan');
          const qty = bread ? 2 + Math.floor(rnd() * 3) : rnd() < 0.8 ? 1 : 2;
          const opts = addonsByItem.get(it.id) ?? [];
          const addons = opts.filter((a) => a.price > 0).filter(() => rnd() < 0.18).slice(0, 1).map((a) => ({ id: a.id, name: a.name, price: a.price }));
          const addonsTotal = round2(addons.reduce((t, a) => t + a.price, 0));
          return { it, qty, addons, addonsTotal, lineTotal: round2((it.price + addonsTotal) * qty) };
        });
        const bill = computeBill({ lineTotals: lines.map((l) => l.lineTotal), orderType: type as any, taxPercent: cfg.billing.tax_percent, packagingCharge: cfg.billing.packaging_charge });
        const fate = rnd();
        const rejected = online && fate < 0.03;
        const cancelled = !rejected && fate > 0.99;
        const accepted = created + (online ? between(0.5, 3) : 0) * minute;
        const code = Math.floor(rnd() * 0xffffffff).toString(16).padStart(8, '0');

        // Kitchen timing
        // With sync on, the kitchen plans with learned prep times (what the real system does after the first weeks).
        const plan = (it: any) => (synced ? it.prep_time_min * (TRUE_PREP_FACTOR[it.name] ?? 1) : it.prep_time_min);
        const maxPlanned = Math.max(...lines.map((l) => plan(l.it)));
        const timed = lines.map((l) => {
          const planned = plan(l.it);
          const fire = accepted + (synced ? Math.max(0, maxPlanned - planned - cfg.kitchen.kot_buffer_min) : 0) * minute;
          const start = fire + between(0.2, synced ? 1.5 : 3.5) * minute;
          const cook = Math.max(1, l.it.prep_time_min * (TRUE_PREP_FACTOR[l.it.name] ?? 1) * (1 + 0.1 * gauss()));
          let ready = start + cook * minute;
          let started = start;
          if (rnd() < 0.06) started = ready - between(0.1, 0.5) * minute; // chef tapped Start late
          return { ...l, fire, started, ready, planned };
        });
        const ready = Math.max(...timed.map((t) => t.ready));
        const delivery = type === 'delivery';
        const picked = delivery ? ready + between(2, 6) * minute : null;
        const delivered = picked ? picked + between(14, 32) * minute : null;
        const completed = !delivery ? ready + between(1, 4) * minute : null;
        const status = rejected ? 'rejected' : cancelled ? 'cancelled' : delivery ? 'delivered' : 'completed';
        const method = rnd() < 0.55 ? 'upi' : rnd() < 0.67 ? 'cash' : 'card';
        const paidAt = rejected || cancelled ? null : (delivered ?? completed)!;
        const oid = Number(insOrder.run(
          code, type, source, type === 'dine_in' ? `Table ${1 + Math.floor(rnd() * 12)}` : name,
          type === 'dine_in' ? '' : `98${Math.floor(10000000 + rnd() * 89999999)}`,
          delivery ? `${1 + Math.floor(rnd() * 200)}, ${pick(AREAS)}, Bengaluru` : '',
          type === 'dine_in' ? String(1 + Math.floor(rnd() * 12)) : '', '',
          status, rejected ? pick(['Kitchen too busy', 'Outside delivery area', 'Item unavailable']) : '',
          bill.subtotal, bill.tax, bill.packaging, bill.total,
          paidAt ? method : null, paidAt ? 1 : 0, delivery && !rejected ? pick(riders) : null,
          iso(created), rejected ? null : iso(accepted), rejected || cancelled ? null : iso(ready),
          picked && !rejected && !cancelled ? iso(picked) : null, delivered && !rejected && !cancelled ? iso(delivered) : null,
          completed && !rejected && !cancelled ? iso(completed) : null, rejected ? iso(accepted) : null, paidAt ? iso(paidAt) : null,
          synced && !rejected ? 1 : 0,
        ).lastInsertRowid);
        orderCount++;
        for (const t of timed) {
          const cooked = !rejected && !cancelled;
          const lineId = Number(insItem.run(
            oid, t.it.id, t.it.name, t.it.price, t.qty, JSON.stringify(t.addons), t.addonsTotal, t.lineTotal, t.it.station, t.it.prep_time_min,
            cooked ? 'ready' : 'queued', cooked ? iso(t.started) : null, cooked ? iso(t.ready) : null, rejected ? null : iso(t.fire), t.planned,
          ).lastInsertRowid);
          if (!cooked) continue;
          const need = lineRequirements(d, { item_id: t.it.id, qty: t.qty, addons_json: JSON.stringify(t.addons) });
          for (const [ingId, q] of need) {
            insMove.run(ingId, 'consumption', -q, `${t.qty} × ${t.it.name}, order #${oid}`, iso(t.ready), lineId, null);
            const m = consumption.get(ingId) ?? new Map<string, number>();
            m.set(day, (m.get(day) ?? 0) + q);
            consumption.set(ingId, m);
          }
        }
      }
    }

    // Stock history, worked backwards from today's stock: deliveries arrive at 10:00, weekly counts on Sunday night.
    const ings = d.prepare('SELECT i.*, COALESCE(v.lead_time_days, 1) lead FROM ingredients i LEFT JOIN vendors v ON v.id = i.vendor_id').all() as any[];
    const deliveries = new Map<string, { vendor: number; day: string; lines: { ing: number; qty: number }[] }>();
    for (const ing of ings) {
      const per = consumption.get(ing.id) ?? new Map<string, number>();
      const avg = [...per.values()].reduce((a, b) => a + b, 0) / days;
      const maxLevel = Math.max(ing.reorder_level * 2.5, avg * (ing.lead + cfg.decisions.cover_days + cfg.decisions.safety_stock_days));
      let closing = ing.stock;
      for (let back = 1; back <= days; back++) {
        const day = addDaysKey(today, -back);
        const sunday = new Date(day + 'T12:00:00Z').getUTCDay() === 0;
        let preCount = closing;
        if (sunday && closing > 0) {
          const delta = -round2(closing * between(0.005, 0.035)); // unrecorded wastage found at the weekly count
          preCount = round2(closing - delta);
          if (Math.abs(delta) >= 0.01) insMove.run(ing.id, 'correction', delta, 'Weekly stock count', localToIso(day, 23, 30, tz), null, null);
        }
        const used = per.get(day) ?? 0;
        const afterDelivery = round2(preCount + used);
        let opening = afterDelivery;
        if (afterDelivery > maxLevel && ing.vendor_id) {
          const low = round2(Math.max(ing.reorder_level * between(0.5, 1.0), 0));
          const qty = round2(afterDelivery - low);
          if (qty > 0) {
            opening = low;
            const key = `${ing.vendor_id}|${day}`;
            const dl = deliveries.get(key) ?? { vendor: ing.vendor_id as number, day, lines: [] as { ing: number; qty: number }[] };
            dl.lines.push({ ing: ing.id, qty });
            deliveries.set(key, dl);
          }
        }
        closing = opening;
      }
    }
    // Each delivery becomes an approved, received purchase order.
    for (const dl of deliveries.values()) {
      const lead = (d.prepare('SELECT lead_time_days l FROM vendors WHERE id = ?').get(dl.vendor) as any)?.l ?? 1;
      const created = localToIso(addDaysKey(dl.day, -lead), 18, 0, tz);
      const approved = new Date(new Date(created).getTime() + between(5, 40) * minute).toISOString();
      const received = localToIso(dl.day, 10, between(0, 50), tz);
      const edited = rnd() < 0.2 ? 1 : 0;
      const poId = Number(d.prepare(`INSERT INTO purchase_orders (vendor_id,status,required_by,message,message_source,edited,created_at,approved_by,approved_at,received_at,is_demo)
        VALUES (?, 'received', ?, '', 'template', ?, ?, (SELECT id FROM users WHERE role = 'manager' LIMIT 1), ?, ?, 1)`).run(dl.vendor, dl.day, edited, created, approved, received).lastInsertRowid);
      for (const l of dl.lines) {
        const suggested = edited ? round2(l.qty * between(0.75, 0.9)) : l.qty;
        d.prepare('INSERT INTO po_items (po_id, ingredient_id, suggested_qty, qty, received_qty) VALUES (?,?,?,?,?)').run(poId, l.ing, suggested, l.qty, l.qty);
        const vname = (d.prepare('SELECT name FROM vendors WHERE id = ?').get(dl.vendor) as any).name;
        insMove.run(l.ing, 'stock_in', l.qty, `PO #${poId} from ${vname}`, received, null, poId);
      }
      d.prepare('UPDATE purchase_orders SET message = ? WHERE id = ?').run(templateMessage(poForMessage(d, poId, cfg)), poId);
    }
  })();
  return { orders: orderCount };
}
