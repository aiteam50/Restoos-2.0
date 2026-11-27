import type { DB } from './sqlite';
import { transaction } from './sqlite';
import type { AppConfig } from './config';
import { reservedStock, refreshAutoAvailability } from './stock';
import { dayKey } from './time';
import { emit } from './events';
import { writeVendorMessage, type PoForMessage } from './ai';

export class PurchaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PurchaseError';
  }
}

type Signal = { fired: boolean; value: number | null; note: string };
export type ReorderEval = {
  id: number; name: string; unit: string; stock: number; reserved: number; effective: number; reorder_level: number;
  vendor_id: number | null; vendor_name: string | null; lead_days: number;
  avg7: number | null; weekday: number | null;
  signals: { level: Signal; trend: Signal; weekday: Signal };
  agree: number; decision: 'reorder' | 'watch' | 'ok'; suggestedQty: number; daysLeft: number | null;
};

const STEP: Record<string, number> = { kg: 0.5, L: 0.5, g: 5, ml: 50, pcs: 10 };
export const roundUp = (q: number, unit: string) => {
  const s = STEP[unit] ?? 1;
  return Math.max(s, Math.ceil(q / s - 1e-9) * s);
};
const r2 = (n: number) => Math.round(n * 100) / 100;

function addDays(dateKey: string, n: number) {
  const d = new Date(dateKey + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Daily consumption per ingredient for the last N complete days, by the restaurant's calendar. */
export function dailyConsumption(d: DB, tz: string, days: number, now = new Date()) {
  const since = new Date(now.getTime() - (days + 2) * 86400000).toISOString();
  const rows = d.prepare(`SELECT ingredient_id, qty, created_at FROM stock_movements WHERE type = 'consumption' AND created_at >= ?`).all(since) as any[];
  const today = dayKey(now, tz);
  const openDays = new Set<string>();
  const per = new Map<number, Map<string, number>>();
  for (const r of rows) {
    const k = dayKey(r.created_at, tz);
    if (k >= today) continue;
    openDays.add(k);
    const m = per.get(r.ingredient_id) ?? new Map<string, number>();
    m.set(k, (m.get(k) ?? 0) - r.qty);
    per.set(r.ingredient_id, m);
  }
  return { per, openDays, today };
}

/** PRD section 6: three signals, a draft PO only when at least `min_agreeing` say stock won't last. */
export function evaluateReorders(d: DB, cfg: AppConfig, now = new Date()): ReorderEval[] {
  const tz = cfg.restaurant.timezone;
  const dec = cfg.decisions;
  const { per, openDays, today } = dailyConsumption(d, tz, dec.history_days, now);
  const reserved = reservedStock(d);
  const tomorrowDow = new Date(addDays(today, 1) + 'T12:00:00Z').getUTCDay();
  const ings = d.prepare(`SELECT i.*, v.name vendor_name, COALESCE(v.lead_time_days, 1) lead FROM ingredients i LEFT JOIN vendors v ON v.id = i.vendor_id ORDER BY i.name`).all() as any[];

  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, -(i + 1)));
  const open7 = last7.filter((k) => openDays.has(k));
  const sameDow = Array.from({ length: 4 }, (_, i) => addDays(today, 1 - 7 * (i + 1))).filter((k) => new Date(k + 'T12:00:00Z').getUTCDay() === tomorrowDow && openDays.has(k));

  return ings.map((i) => {
    const m = per.get(i.id) ?? new Map<string, number>();
    const res = reserved.get(i.id) ?? 0;
    const effective = r2(i.stock - res);
    const horizon = i.lead + dec.safety_stock_days;
    const avg7 = open7.length >= 3 ? open7.reduce((t, k) => t + (m.get(k) ?? 0), 0) / open7.length : null;
    const weekday = sameDow.length >= 2 ? sameDow.reduce((t, k) => t + (m.get(k) ?? 0), 0) / sameDow.length : null;
    const level: Signal = { fired: effective <= i.reorder_level, value: effective, note: `${effective} ${i.unit} free vs reorder level ${i.reorder_level}` };
    const trend: Signal = avg7 == null
      ? { fired: false, value: null, note: 'not enough history (need 3 open days in the last 7)' }
      : { fired: avg7 * horizon >= effective, value: r2(avg7), note: `${r2(avg7)} ${i.unit}/day × ${horizon} days to next delivery = ${r2(avg7 * horizon)}` };
    const wk: Signal = weekday == null
      ? { fired: false, value: null, note: 'not enough same-weekday history (need 2 of the last 4 weeks)' }
      : { fired: weekday * horizon >= effective, value: r2(weekday), note: `${r2(weekday)} ${i.unit}/day on this weekday × ${horizon} days = ${r2(weekday * horizon)}` };
    const agree = [level, trend, wk].filter((s) => s.fired).length;
    const decision = agree >= dec.min_agreeing ? 'reorder' : agree >= 1 ? 'watch' : 'ok';
    const daily = Math.max(avg7 ?? 0, weekday ?? 0);
    const target = daily > 0 ? daily * (i.lead + dec.cover_days + dec.safety_stock_days) : i.reorder_level * 2;
    const suggestedQty = roundUp(Math.max(target - effective, i.reorder_level - effective, 0), i.unit);
    return {
      id: i.id, name: i.name, unit: i.unit, stock: i.stock, reserved: r2(res), effective, reorder_level: i.reorder_level,
      vendor_id: i.vendor_id, vendor_name: i.vendor_name, lead_days: i.lead, avg7: avg7 == null ? null : r2(avg7), weekday: weekday == null ? null : r2(weekday),
      signals: { level, trend, weekday: wk }, agree, decision, suggestedQty,
      daysLeft: daily > 0 ? Math.round((effective / daily) * 10) / 10 : null,
    } satisfies ReorderEval;
  });
}

export function templateMessage(po: PoForMessage) {
  const lines = po.items.map((i) => `- ${i.name}: ${i.qty} ${i.unit}`).join('\n');
  return `Hello ${po.vendor},\nThis is ${po.restaurant} (${po.restaurantPhone}). Please deliver the following by ${po.requiredBy}:\n${lines}\nKindly confirm availability and price. Thank you!\n– ${po.restaurant}, ${po.address}`;
}

export function poForMessage(d: DB, poId: number, cfg: AppConfig): PoForMessage {
  const po = d.prepare('SELECT p.*, v.name vendor FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id WHERE p.id = ?').get(poId) as any;
  const items = d.prepare('SELECT pi.qty, i.name, i.unit FROM po_items pi JOIN ingredients i ON i.id = pi.ingredient_id WHERE pi.po_id = ? ORDER BY i.name').all(poId) as any[];
  const when = new Date(po.required_by + 'T12:00:00Z').toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
  return {
    restaurant: cfg.restaurant.name, restaurantPhone: cfg.restaurant.phone, address: cfg.restaurant.address,
    vendor: po.vendor, requiredBy: when, items: items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit })),
  };
}

function openIngredientIds(d: DB, snoozeHours: number, now: Date) {
  const open = new Set((d.prepare(`SELECT pi.ingredient_id FROM po_items pi JOIN purchase_orders p ON p.id = pi.po_id WHERE p.status IN ('draft','sent')`).all() as any[]).map((r) => r.ingredient_id));
  const since = new Date(now.getTime() - snoozeHours * 3600000).toISOString();
  for (const r of d.prepare(`SELECT pi.ingredient_id FROM po_items pi JOIN purchase_orders p ON p.id = pi.po_id WHERE p.status = 'skipped' AND p.skipped_at >= ?`).all(since) as any[]) open.add(r.ingredient_id);
  return open;
}

function addToDraft(d: DB, e: ReorderEval, cfg: AppConfig, now: Date) {
  const today = dayKey(now, cfg.restaurant.timezone);
  const requiredBy = addDays(today, e.lead_days);
  let po = d.prepare(`SELECT * FROM purchase_orders WHERE vendor_id = ? AND status = 'draft' ORDER BY id DESC LIMIT 1`).get(e.vendor_id) as any;
  if (!po) {
    const id = Number(d.prepare(`INSERT INTO purchase_orders (vendor_id, status, required_by, created_at) VALUES (?, 'draft', ?, ?)`).run(e.vendor_id, requiredBy, now.toISOString()).lastInsertRowid);
    po = { id };
  } else if (requiredBy > po.required_by) {
    d.prepare('UPDATE purchase_orders SET required_by = ? WHERE id = ?').run(requiredBy, po.id);
  }
  d.prepare('INSERT INTO po_items (po_id, ingredient_id, suggested_qty, qty, signals_json) VALUES (?,?,?,?,?)')
    .run(po.id, e.id, e.suggestedQty, e.suggestedQty, JSON.stringify({ ...e.signals, agree: e.agree, avg7: e.avg7, weekday: e.weekday, effective: e.effective }));
  const msg = templateMessage(poForMessage(d, po.id, cfg));
  d.prepare(`UPDATE purchase_orders SET message = ?, message_source = 'template' WHERE id = ?`).run(msg, po.id);
  return po.id as number;
}

/** Raises or extends a draft PO per vendor for every ingredient the signals say to reorder. Never sends anything. */
export function draftReorders(d: DB, cfg: AppConfig, now = new Date()) {
  const evals = evaluateReorders(d, cfg, now);
  const skip = openIngredientIds(d, cfg.decisions.skip_snooze_hours, now);
  const changed = new Set<number>();
  const tx = transaction(d, () => {
    for (const e of evals) {
      if (e.decision !== 'reorder' || skip.has(e.id) || !e.vendor_id) continue;
      changed.add(addToDraft(d, e, cfg, now));
    }
  });
  tx();
  if (changed.size) emit(['purchasing']);
  return [...changed];
}

/** Manager adds a "watch" item to a draft by hand. */
export function addManually(d: DB, ingredientId: number, cfg: AppConfig, now = new Date()) {
  const e = evaluateReorders(d, cfg, now).find((x) => x.id === ingredientId);
  if (!e) throw new PurchaseError('Ingredient not found.');
  if (!e.vendor_id) throw new PurchaseError(`${e.name} has no vendor. Set one on the Inventory page first.`);
  const open = d.prepare(`SELECT 1 FROM po_items pi JOIN purchase_orders p ON p.id = pi.po_id WHERE pi.ingredient_id = ? AND p.status IN ('draft','sent')`).get(ingredientId);
  if (open) throw new PurchaseError(`${e.name} is already on an open purchase order.`);
  const id = transaction(d, () => addToDraft(d, e, cfg, now))();
  emit(['purchasing']);
  return id;
}

/** Called after any stock change: switch dishes on/off and draft POs. */
export function afterStockChange(d: DB, cfg: AppConfig) {
  refreshAutoAvailability(d);
  const drafted = draftReorders(d, cfg);
  emit(['stock']);
  return drafted;
}

/** Manager approval (PRD: nothing reaches a vendor without an approval record). */
export function approvePO(d: DB, poId: number, edits: { qty: Map<number, number>; message: string }, userId: number, cfg: AppConfig) {
  transaction(d, () => {
    const po = d.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as any;
    if (!po) throw new PurchaseError('Purchase order not found.');
    if (po.status !== 'draft') throw new PurchaseError(`PO #${poId} is already ${po.status}.`);
    const items = d.prepare('SELECT * FROM po_items WHERE po_id = ?').all(poId) as any[];
    let edited = 0;
    for (const it of items) {
      const q = edits.qty.has(it.id) ? edits.qty.get(it.id)! : it.qty;
      if (!(Number.isFinite(q) && q >= 0)) throw new PurchaseError('Quantities must be zero or more.');
      if (Math.abs(q - it.suggested_qty) > 1e-9) edited = 1;
      if (q === 0) d.prepare('DELETE FROM po_items WHERE id = ?').run(it.id);
      else d.prepare('UPDATE po_items SET qty = ? WHERE id = ?').run(q, it.id);
    }
    const left = d.prepare('SELECT COUNT(*) c FROM po_items WHERE po_id = ?').get(poId) as any;
    if (left.c === 0) throw new PurchaseError('Keep at least one item, or use Skip.');
    let message = edits.message.trim();
    let source = po.message_source;
    const qtyChanged = items.some((it) => edits.qty.has(it.id) && Math.abs(edits.qty.get(it.id)! - it.qty) > 1e-9);
    if (message === po.message.trim() && qtyChanged) {
      message = templateMessage(poForMessage(d, poId, cfg));
      source = 'template';
    } else if (message !== po.message.trim()) source = 'edited';
    if (!message) throw new PurchaseError('The message cannot be empty.');
    d.prepare(`UPDATE purchase_orders SET status = 'sent', message = ?, message_source = ?, edited = ?, approved_by = ?, approved_at = ? WHERE id = ?`)
      .run(message, source, edited, userId, new Date().toISOString(), poId);
  })();
  emit(['purchasing']);
}

export function skipPO(d: DB, poId: number) {
  const r = d.prepare(`UPDATE purchase_orders SET status = 'skipped', skipped_at = ? WHERE id = ? AND status = 'draft'`).run(new Date().toISOString(), poId);
  if (!r.changes) throw new PurchaseError('Only a draft can be skipped.');
  emit(['purchasing']);
}

/** Goods arrived: add what was actually received to stock, linked to the PO. */
export function receivePO(d: DB, poId: number, received: Map<number, number>, userId: number, cfg: AppConfig) {
  transaction(d, () => {
    const po = d.prepare('SELECT p.*, v.name vendor FROM purchase_orders p JOIN vendors v ON v.id = p.vendor_id WHERE p.id = ?').get(poId) as any;
    if (!po) throw new PurchaseError('Purchase order not found.');
    if (po.status !== 'sent') throw new PurchaseError('Only a sent PO can be received.');
    const ts = new Date().toISOString();
    for (const it of d.prepare('SELECT pi.*, i.stock FROM po_items pi JOIN ingredients i ON i.id = pi.ingredient_id WHERE po_id = ?').all(poId) as any[]) {
      const q = received.has(it.id) ? received.get(it.id)! : it.qty;
      if (!(Number.isFinite(q) && q >= 0)) throw new PurchaseError('Received quantities must be zero or more.');
      d.prepare('UPDATE po_items SET received_qty = ? WHERE id = ?').run(q, it.id);
      if (q > 0) {
        d.prepare('UPDATE ingredients SET stock = ? WHERE id = ?').run(r2(it.stock + q), it.ingredient_id);
        d.prepare(`INSERT INTO stock_movements (ingredient_id, type, qty, reason, user_id, created_at, po_id) VALUES (?, 'stock_in', ?, ?, ?, ?, ?)`)
          .run(it.ingredient_id, q, `PO #${poId} from ${po.vendor}`, userId, ts, poId);
      }
    }
    d.prepare(`UPDATE purchase_orders SET status = 'received', received_at = ? WHERE id = ?`).run(ts, poId);
  })();
  afterStockChange(d, cfg);
  emit(['purchasing']);
}

/** Rewrites template messages on drafts with Claude, when a key is configured. Safe to call in the background. */
export async function aiRewriteDrafts(d: DB, cfg: AppConfig, onlyPoId?: number, fetchImpl?: typeof fetch) {
  const drafts = d.prepare(`SELECT id FROM purchase_orders WHERE status = 'draft' AND message_source = 'template'${onlyPoId ? ' AND id = ?' : ''}`).all(...(onlyPoId ? [onlyPoId] : [])) as any[];
  let done = 0;
  for (const p of drafts) {
    const text = await writeVendorMessage(poForMessage(d, p.id, cfg), { model: cfg.ai.model, apiKeyEnv: cfg.ai.api_key_env, timeoutSeconds: cfg.ai.timeout_seconds }, fetchImpl);
    if (text) {
      const r = d.prepare(`UPDATE purchase_orders SET message = ?, message_source = 'ai' WHERE id = ? AND status = 'draft' AND message_source = 'template'`).run(text, p.id);
      done += Number(r.changes);
    }
  }
  if (done) emit(['purchasing']);
  return done;
}
