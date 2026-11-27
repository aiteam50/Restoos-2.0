import { describe, it, expect, beforeEach } from 'vitest';
import type { DB } from '@/lib/sqlite';
import { DatabaseSync } from '@/lib/sqlite';
import { openDb } from '@/lib/db';
import { seed } from '@/lib/seed';
import { parseConfig, type AppConfig } from '@/lib/config';
import fs from 'fs';
import { planFiring, learnedPrep, isBatchTap } from '@/lib/kitchen';
import { applyAction, autoAccept, createOrder, getOrder, pickRider, setItemStatus, type OrderInput } from '@/lib/orders';
import { recordMovement } from '@/lib/inventory';
import { reservedStock } from '@/lib/stock';
import { approvePO, draftReorders, evaluateReorders, receivePO, skipPO, aiRewriteDrafts } from '@/lib/purchasing';
import { writeVendorMessage } from '@/lib/ai';
import { seedHistory } from '@/lib/demo';
import { SCHEMA } from '@/lib/schema';
import { migrate } from '@/lib/migrate';

const baseCfg = parseConfig(fs.readFileSync('config.yaml', 'utf8'));
const cfgWith = (patch: (c: AppConfig) => void) => { const c = structuredClone(baseCfg); patch(c); return c; };
const cfg = cfgWith((c) => { c.delivery.auto_assign_rider = false; });
const s = { taxPercent: 5, packagingCharge: 20, maxQty: 50, cfg };
let d: DB;
const item = (n: string) => (d.prepare('SELECT id FROM menu_items WHERE name = ?').get(n) as any).id as number;
const ing = (n: string) => d.prepare('SELECT * FROM ingredients WHERE name = ?').get(n) as any;
const addon = (n: string) => (d.prepare('SELECT id FROM addons WHERE name = ?').get(n) as any).id as number;
const pos = (items: OrderInput['items'], extra: Partial<OrderInput> = {}): OrderInput => ({ type: 'dine_in', source: 'pos', customer_name: 'T', phone: '', items, ...extra });
const lines = (orderId: number) => d.prepare('SELECT * FROM order_items WHERE order_id = ? ORDER BY id').all(orderId) as any[];

beforeEach(() => {
  d = openDb(':memory:', { autoSeed: false });
  seed(d, { withOrders: false });
});

describe('synchronised KOT firing (F-10)', () => {
  const now = new Date('2026-11-25T12:00:00Z');
  const base = { now, bufferMin: 2, sync: true, stationLoad: new Map<string, number>(), stationLimit: 8 };
  it('fires the biryani now and the milkshake later so both are ready together', () => {
    const p = planFiring([{ id: 1, prep: 15, station: 'main' }, { id: 2, prep: 5, station: 'beverage' }], base);
    expect(p.fireAt.get(1)!.getTime()).toBe(now.getTime());
    expect((p.fireAt.get(2)!.getTime() - now.getTime()) / 60000).toBe(8); // 15 − 5 − 2 buffer (test uses 2)
    expect(p.synced).toBe(true);
  });
  it('fires everything at once when sync is off or a station is overloaded', () => {
    const ls = [{ id: 1, prep: 15, station: 'main' }, { id: 2, prep: 5, station: 'beverage' }];
    expect(planFiring(ls, { ...base, sync: false }).fireAt.get(2)!.getTime()).toBe(now.getTime());
    const p = planFiring(ls, { ...base, stationLoad: new Map([['main', 8]]) });
    expect(p.synced).toBe(false);
    expect(p.override).toMatch(/main station has 9 open items/);
  });
  it('stores fire times when an order is accepted', () => {
    const { id } = createOrder(d, pos([{ item_id: item('Chicken Dum Biryani'), qty: 1 }, { item_id: item('Chocolate Milkshake'), qty: 1 }]), s);
    const [biryani, shake] = lines(id);
    const gap = (new Date(shake.fire_at).getTime() - new Date(biryani.fire_at).getTime()) / 60000;
    expect(gap).toBeCloseTo(15 - 5 - cfg.kitchen.kot_buffer_min, 5);
    expect(getOrder(d, id).sync_firing).toBe(1);
  });
});

describe('learned prep times', () => {
  const k = { ...baseCfg.kitchen, learn_prep_time_min_samples: 3, learn_window: 20 };
  const cook = (itemId: number, minutes: number) => {
    const { id } = createOrder(d, pos([{ item_id: itemId, qty: 1 }]), s);
    const l = lines(id)[0];
    const start = new Date('2026-11-01T10:00:00Z');
    d.prepare(`UPDATE order_items SET kitchen_status='ready', started_at=?, ready_at=? WHERE id=?`).run(start.toISOString(), new Date(start.getTime() + minutes * 60000).toISOString(), l.id);
  };
  it('uses the stated time until there are enough clean samples, then the median', () => {
    const b = item('Veg Biryani');
    cook(b, 18); cook(b, 17);
    expect(learnedPrep(d, b, 15, k).source).toBe('stated');
    cook(b, 19); cook(b, 1); // the 1-minute cook is a batch tap and is ignored
    const l = learnedPrep(d, b, 15, k);
    expect(l.source).toBe('learned');
    expect(l.minutes).toBe(18);
  });
  it('ignores learned times that disagree with the menu by more than the limit', () => {
    const b = item('Jeera Rice');
    cook(b, 20); cook(b, 21); cook(b, 22);
    expect(learnedPrep(d, b, 6, k).source).toBe('stated');
  });
  it('flags implausibly fast cooks as batch taps', () => {
    expect(isBatchTap(1, 15, 0.3)).toBe(true);
    expect(isBatchTap(12, 15, 0.3)).toBe(false);
  });
});

describe('recipes and automatic stock deduction (F-11)', () => {
  it('reserves on accept and deducts recipe × qty (with add-ons) when the item is ready', () => {
    const chicken0 = ing('Chicken').stock, curd0 = ing('Curd').stock;
    const { id } = createOrder(d, pos([{ item_id: item('Chicken Dum Biryani'), qty: 2, addon_ids: [addon('Extra raita')] }]), s);
    expect(reservedStock(d).get(ing('Chicken').id)).toBeCloseTo(0.5);
    setItemStatus(d, lines(id)[0].id, 'ready', cfg);
    expect(ing('Chicken').stock).toBeCloseTo(chicken0 - 0.5);
    expect(ing('Curd').stock).toBeCloseTo(curd0 - 2 * 0.06 - 2 * 0.08);
    expect(reservedStock(d).get(ing('Chicken').id) ?? 0).toBe(0);
    const moves = d.prepare(`SELECT COUNT(*) c FROM stock_movements WHERE type='consumption' AND order_item_id=?`).get(lines(id)[0].id) as any;
    expect(moves.c).toBe(8);
  });
  it('never goes negative and records the shortfall', () => {
    d.prepare(`UPDATE ingredients SET stock = 0.1 WHERE name = 'Paneer'`).run();
    d.prepare(`UPDATE menu_items SET available = 1, auto_off = 0`).run();
    const { id } = createOrder(d, pos([{ item_id: item('Paneer Tikka'), qty: 1 }]), s);
    setItemStatus(d, lines(id)[0].id, 'ready', cfg);
    expect(ing('Paneer').stock).toBe(0);
    const m = d.prepare(`SELECT reason FROM stock_movements WHERE type='consumption' AND ingredient_id=?`).get(ing('Paneer').id) as any;
    expect(m.reason).toMatch(/short by 0.1 kg/);
  });
  it('switches dishes off when stock runs out and back on after a stock-in; manual sold-out stays', () => {
    recordMovement(d, { ingredientId: ing('Paneer').id, type: 'correction', qty: 0.1, reason: 'count' }, cfg);
    const avail = (n: string) => (d.prepare('SELECT available, auto_off FROM menu_items WHERE name = ?').get(n) as any);
    expect(avail('Paneer Tikka')).toEqual(expect.objectContaining({ available: 0, auto_off: 1 }));
    expect(avail('Paneer Butter Masala').available).toBe(0);
    expect(avail('Rasmalai').auto_off).toBe(0); // manually sold out in the seed
    recordMovement(d, { ingredientId: ing('Paneer').id, type: 'stock_in', qty: 5 }, cfg);
    expect(avail('Paneer Tikka')).toEqual(expect.objectContaining({ available: 1, auto_off: 0 }));
    expect(avail('Rasmalai').available).toBe(0);
  });
});

describe('purchasing assistant (F-13)', () => {
  const now = new Date();
  beforeEach(() => { seedHistory(d, cfg, { now }); });

  it('drafts a PO only when at least 2 of 3 signals agree, grouped by vendor', () => {
    const evals = new Map(evaluateReorders(d, cfg, now).map((e) => [e.name, e]));
    expect(evals.get('Chicken')!.decision).toBe('reorder');
    expect(evals.get('Basmati rice')!.decision).toBe('ok');
    const onlyLevel = [...evals.values()].find((e) => e.signals.level.fired && e.agree === 1);
    if (onlyLevel) expect(onlyLevel.decision).toBe('watch');
    const ids = draftReorders(d, cfg, now);
    expect(ids.length).toBeGreaterThan(0);
    const vendors = d.prepare(`SELECT vendor_id, COUNT(*) c FROM purchase_orders WHERE status='draft' GROUP BY vendor_id`).all() as any[];
    expect(vendors.every((v) => v.c === 1)).toBe(true);
    expect(draftReorders(d, cfg, now)).toEqual([]); // no duplicates
  });
  it('requires approval, records edits, then adds received goods to stock', () => {
    const [poId] = draftReorders(d, cfg, now);
    const items = d.prepare('SELECT * FROM po_items WHERE po_id = ?').all(poId) as any[];
    const first = items[0];
    const stock0 = (d.prepare('SELECT stock FROM ingredients WHERE id = ?').get(first.ingredient_id) as any).stock;
    const po0 = d.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as any;
    approvePO(d, poId, { qty: new Map([[first.id, first.qty + 1]]), message: po0.message }, 1, cfg);
    const po = d.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as any;
    expect(po.status).toBe('sent');
    expect(po.edited).toBe(1);
    expect(po.approved_by).toBe(1);
    expect(po.message).toContain(String(first.qty + 1)); // message rebuilt with the new quantity
    receivePO(d, poId, new Map(), 1, cfg);
    const stock1 = (d.prepare('SELECT stock FROM ingredients WHERE id = ?').get(first.ingredient_id) as any).stock;
    expect(stock1).toBeCloseTo(stock0 + first.qty + 1);
  });
  it('does not redraft a skipped item during the snooze period', () => {
    const [poId] = draftReorders(d, cfg, now);
    skipPO(d, poId);
    const again = draftReorders(d, cfg, now);
    const ingIds = (d.prepare('SELECT ingredient_id FROM po_items WHERE po_id = ?').all(poId) as any[]).map((r) => r.ingredient_id);
    for (const id of again) {
      const redrafted = (d.prepare('SELECT ingredient_id FROM po_items WHERE po_id = ?').all(id) as any[]).map((r) => r.ingredient_id);
      expect(redrafted.some((x) => ingIds.includes(x))).toBe(false);
    }
  });
  it('uses the AI wording only when the reply keeps every item and quantity', async () => {
    const [poId] = draftReorders(d, cfg, now);
    const items = d.prepare('SELECT pi.qty, i.name, i.unit FROM po_items pi JOIN ingredients i ON i.id = pi.ingredient_id WHERE po_id = ?').all(poId) as any[];
    process.env.TEST_AI_KEY = 'x';
    const c = cfgWith((x) => { x.ai.api_key_env = 'TEST_AI_KEY'; });
    const reply = (text: string) => (async () => new Response(JSON.stringify({ content: [{ type: 'text', text }] }), { status: 200 })) as typeof fetch;
    const bad = await aiRewriteDrafts(d, c, poId, reply('Hi, please send the usual stuff.'));
    expect(bad).toBe(0);
    const good = `Dear supplier, please deliver ${items.map((i) => `${i.name} ${i.qty} ${i.unit}`).join(', ')}. Kindly confirm.`;
    expect(await aiRewriteDrafts(d, c, poId, reply(good))).toBe(1);
    expect((d.prepare('SELECT message_source FROM purchase_orders WHERE id = ?').get(poId) as any).message_source).toBe('ai');
    delete process.env.TEST_AI_KEY;
    expect(await writeVendorMessage({ restaurant: 'R', restaurantPhone: '1', address: 'a', vendor: 'V', requiredBy: 'x', items: [] }, { model: 'm', apiKeyEnv: 'TEST_AI_KEY', timeoutSeconds: 1 })).toBeNull();
  });
});

describe('automation (F-14, F-15)', () => {
  const online = (): OrderInput => ({ type: 'delivery', source: 'online', customer_name: 'A', phone: '9876543210', address: 'x', items: [{ item_id: item('Veg Biryani'), qty: 1 }] });
  it('auto-accepts online orders only while the kitchen is under the limit', () => {
    const c = cfgWith((x) => { x.automation.auto_accept_online = true; x.automation.auto_accept_max_open_orders = 1; x.delivery.auto_assign_rider = false; });
    const a = createOrder(d, online(), { ...s, cfg: c });
    expect(autoAccept(d, a.id, c)).toBe(true);
    const b = createOrder(d, online(), { ...s, cfg: c });
    expect(autoAccept(d, b.id, c)).toBe(false);
    expect(getOrder(d, b.id).status).toBe('new');
  });
  it('auto-assigns the free rider who has been idle longest', () => {
    const c = cfgWith((x) => { x.delivery.auto_assign_rider = true; });
    const [ravi, arjun] = (d.prepare('SELECT id FROM riders ORDER BY id').all() as any[]).map((r) => r.id);
    d.prepare(`INSERT INTO orders (code,type,source,status,subtotal,tax,packaging,total,created_at,rider_id,delivered_at) VALUES ('old','delivery','pos','delivered',1,0,0,1,'2026-01-01',?, '2026-11-20T10:00:00Z')`).run(ravi);
    expect(pickRider(d)).toBe(arjun); // Arjun has never delivered
    const o = createOrder(d, online(), { ...s, cfg: c });
    applyAction(d, o.id, 'accept', {}, c);
    expect(getOrder(d, o.id).rider_id).toBe(arjun);
  });
});

describe('upgrading a Level 1 database', () => {
  it('adds the Level 2 columns and lets stock_movements store consumption, keeping old rows', () => {
    const old = new DatabaseSync(':memory:');
    old.exec(SCHEMA.replace(",'consumption'", '').replace(/,\n  order_item_id INTEGER,\n  po_id INTEGER/, ''));
    old.exec(`INSERT INTO vendors (name) VALUES ('V'); INSERT INTO ingredients (name, unit, stock) VALUES ('Rice','kg',5);
      INSERT INTO stock_movements (ingredient_id, type, qty, created_at) VALUES (1, 'stock_in', 5, '2026-11-01')`);
    expect(() => old.exec(`INSERT INTO stock_movements (ingredient_id, type, qty, created_at) VALUES (1, 'consumption', -1, 'x')`)).toThrow();
    migrate(old);
    old.exec(`INSERT INTO stock_movements (ingredient_id, type, qty, created_at, order_item_id) VALUES (1, 'consumption', -1, 'x', 7)`);
    expect((old.prepare('SELECT COUNT(*) c FROM stock_movements').get() as any).c).toBe(2);
    expect((old.prepare('PRAGMA table_info(order_items)').all() as any[]).map((c) => c.name)).toContain('fire_at');
    migrate(old); // idempotent
  });
});
